/**
 * Bidirectional mapping between NM content blocks and Gemini generateContent wire format.
 *
 * @module domain/repository/llm-protocol/impl/gemini/gemini-content-mapper
 */

import { Guards } from "@/api/common/util/guards.js";
import { MessageBodyText } from "@/internal/domain/component/message/message-body-text-formatter.js";
import { ToolResultFormatter } from "@/internal/domain/component/tool/tool-result.formatter.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { ContentBlock, ToolResultBlock } from "@/api/model/message/content-block.js";
import type { ChatMessageData } from "@/api/model/message/message.js";
import type { LlmToolDefinition } from "@/api/model/llm/index.js";

type GeminiPart = Record<string, unknown>;
type GeminiContent = { role: string; parts: GeminiPart[] };

export const GeminiMapper = {
    /** 非流式响应体 → 内容块；第一个候选者没有 parts 数组按空回复处理。 */
    responseToBlocks(raw: unknown): ContentBlock[] {
        if (Guards.isRecord(raw) && Array.isArray(raw.candidates)) {
            const content = raw.candidates[0]?.content;
            if (Guards.isRecord(content) && Array.isArray(content.parts)) {
                return GeminiMapper.partsToBlocks(content.parts);
            }
        }
        return [];
    },

    /** tool_result 块 → functionResponse part；工具名缺失的孤立块退化为与 token 计数 / 提示词预览一致的纯文本。 */
    toolResultToPart(block: ToolResultBlock): GeminiPart {
        if (block.tool !== "" && block.toolUseId.trim() !== "") {
            return {
                functionResponse: {
                    name: block.tool,
                    response: { output: ToolResultFormatter.forLlm(block) },
                    id: block.toolUseId,
                },
            };
        }
        const text = MessageBodyText.fromBlocks([block]);
        return { text: text !== "" ? text : "[tool_result]" };
    },

    /** NM blocks → Gemini `parts` for one content turn. */
    blocksToParts(blocks: readonly ContentBlock[]): Result<GeminiPart[], AppError> {
        const parts: GeminiPart[] = [];
        let toolUseSignatureEmitted = false;
        for (const block of blocks) {
            switch (block.type) {
                case "text":
                    if (block.text !== "") {
                        parts.push({ text: block.text });
                    }
                    break;
                case "tool_use": {
                    const part: GeminiPart = {
                        functionCall: {
                            name: block.name,
                            args: block.input,
                            id: block.id,
                        },
                    };
                    // Parallel function calls: only the first part carries thought_signature.
                    if (!toolUseSignatureEmitted && block.signature != null) {
                        part.thought_signature = block.signature;
                        toolUseSignatureEmitted = true;
                    }
                    parts.push(part);
                    break;
                }
                case "tool_result":
                    parts.push(GeminiMapper.toolResultToPart(block));
                    break;
                case "thinking": {
                    const part: GeminiPart = { text: block.text, thought: true };
                    if (block.signature != null) {
                        part.thought_signature = block.signature;
                    }
                    parts.push(part);
                    break;
                }
                case "redacted_thinking":
                    break;
                default:
                    break;
            }
        }
        return Result.ok(parts);
    },

    /** Gemini `parts` → NM blocks. */
    partsToBlocks(parts: readonly unknown[]): ContentBlock[] {
        const blocks: ContentBlock[] = [];
        for (const part of parts) {
            if (!Guards.isRecord(part)) {
                continue;
            }
            // Gemini wire thought_signature（snake 或 camelCase）。
            const sig = part.thought_signature ?? part.thoughtSignature;
            const thoughtSignature = typeof sig === "string" && sig !== "" ? sig : undefined;
            if (typeof part.text === "string" && part.text !== "") {
                if (part.thought === true) {
                    // 结构化 thought 字段 → thinking 块
                    blocks.push({
                        type: "thinking",
                        text: part.text,
                        ...(thoughtSignature != null ? { signature: thoughtSignature } : {}),
                    });
                } else {
                    // 非 thought 正文直通为 text，不做内嵌标签清洗
                    blocks.push({ type: "text", text: part.text });
                }
                continue;
            }
            const functionCall = part.functionCall;
            if (Guards.isRecord(functionCall) && typeof functionCall.name === "string") {
                const args = Guards.isRecord(functionCall.args) ? functionCall.args : {};
                const id = typeof functionCall.id === "string" && functionCall.id !== "" ? functionCall.id : `${functionCall.name}-${blocks.length}`;
                blocks.push({
                    type: "tool_use",
                    id,
                    name: functionCall.name,
                    input: args,
                    ...(thoughtSignature != null ? { signature: thoughtSignature } : {}),
                });
            }
        }
        return blocks;
    },

    /**
     * nm-style: keep-public — 协议映射器入口：与 partsToBlocks / blocksToParts 同属 GeminiMapper，生产唯一调用方是 GeminiProtocolRepository，测试也直接消费 mapper；内联会把协议映射逻辑散进仓储。
     * Session history → Gemini `contents[]`.
     */
    chatMessagesToContents(messages: readonly ChatMessageData[]): Result<GeminiContent[], AppError> {
        const out: GeminiContent[] = [];

        for (const msg of messages) {
            const toolResults = msg.content.blocks.filter((b): b is ToolResultBlock => b.type === "tool_result");
            const other = msg.content.blocks.filter((b) => b.type !== "tool_result");

            const resolvable = toolResults.filter((b) => b.tool !== "" && b.toolUseId.trim() !== "");
            const orphaned = toolResults.filter((b) => b.tool === "" || b.toolUseId.trim() === "");

            if (resolvable.length > 0) {
                const synthetic: GeminiContent = {
                    role: "model",
                    parts: resolvable.map((block) => ({ functionCall: { name: block.tool, args: {}, id: block.toolUseId } })),
                };
                const last = out[out.length - 1];
                let covered = false;
                if (last != null && last.role === "model") {
                    const functionCalls = last.parts.map((p) => p.functionCall).filter(Guards.isRecord);
                    const calls = functionCalls.map((fc) => ({ name: typeof fc.name === "string" ? fc.name : "", id: typeof fc.id === "string" ? fc.id : "" })).filter((fc) => fc.name !== "");
                    covered = resolvable.every((block) => calls.some((fc) => fc.name === block.tool && (fc.id === "" || fc.id === block.toolUseId || fc.id === block.tool)));
                }
                if (!covered) {
                    out.push(synthetic);
                }
                out.push({
                    role: "user",
                    parts: resolvable.map((b) => GeminiMapper.toolResultToPart(b)),
                });
            }

            if (orphaned.length > 0) {
                out.push({
                    role: "user",
                    parts: orphaned.map((b) => GeminiMapper.toolResultToPart(b)),
                });
            }

            if (other.length > 0) {
                const parts = GeminiMapper.blocksToParts(other);
                if (!parts.ok) return Result.err(parts.error);
                out.push({
                    role: msg.role === "assistant" ? "model" : "user",
                    parts: parts.value,
                });
            }
        }

        // 先完成 model turn 修补，再合并相邻 user（Step A2 顺序约束）。
        // 相邻 user content 合并：parts 按序拼接，functionResponse part 前置（D2 规则，出站单向操作，不回写内部消息列表）。
        const merged: GeminiContent[] = [];
        for (const content of out) {
            const last = merged[merged.length - 1];
            if (content.role !== "user" || last == null || last.role !== "user") {
                merged.push({ role: content.role, parts: [...content.parts] });
                continue;
            }
            const functionResponseFirst = [...last.parts.filter((part) => part.functionResponse != null), ...content.parts.filter((part) => part.functionResponse != null)];
            const rest = [...last.parts.filter((part) => part.functionResponse == null), ...content.parts.filter((part) => part.functionResponse == null)];
            last.parts = [...functionResponseFirst, ...rest];
        }
        return Result.ok(merged);
    },

    /**
     * NM tool definitions → Gemini `tools` array entry.
     */
    toolsToFunctionDeclarations(tools: readonly LlmToolDefinition[]): unknown[] {
        return [
            {
                functionDeclarations: tools.map((t) => ({
                    name: t.name,
                    description: t.description,
                    parameters: t.inputSchema,
                })),
            },
        ];
    },
} as const;
