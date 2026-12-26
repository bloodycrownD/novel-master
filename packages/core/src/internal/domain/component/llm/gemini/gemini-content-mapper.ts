/**
 * Bidirectional mapping between NM content blocks and Gemini generateContent wire format.
 *
 * @module internal/domain/component/llm/gemini/gemini-content-mapper
 */

import { Guards } from "@/api/common/util/guards.js";
import { MessageBodyText } from "@/internal/domain/component/message/message-body-text-formatter.js";
import { ToolResultFormatter } from "@/internal/domain/component/tool/tool-result.formatter.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { ContentBlock, TextBlock, ThinkingBlock, ToolResultBlock, ToolUseBlock } from "@/api/model/message/content-block.js";
import type { NovelMasterChatMessage } from "@/api/model/message/message.js";
import { GeminiContent, GeminiFunctionCallPart, GeminiFunctionResponsePart, GeminiPart, GeminiTextPart, GeminiThoughtPart } from "@/internal/domain/model/llm/gemini-chat-message.js";

export const GeminiMapper = {
    /** tool_result 块 → functionResponse part；工具名缺失的孤立块退化为与 token 计数 / 提示词预览一致的纯文本。 */
    toolResultToPart(block: ToolResultBlock): GeminiPart {
        if (block.tool !== "" && block.toolUseId.trim() !== "") {
            return new GeminiFunctionResponsePart(block.tool, ToolResultFormatter.forLlm(block), block.toolUseId);
        }
        const text = MessageBodyText.fromBlocks([block]);
        return new GeminiTextPart(text !== "" ? text : "[tool_result]");
    },

    /** NM blocks → Gemini `parts` for one content turn. */
    blocksToParts(blocks: readonly ContentBlock[]): Result<GeminiPart[], AppError> {
        const parts: GeminiPart[] = [];
        let toolUseSignatureEmitted = false;
        for (const block of blocks) {
            switch (block.type) {
                case "text":
                    if (block.text !== "") {
                        parts.push(new GeminiTextPart(block.text));
                    }
                    break;
                case "tool_use": {
                    // Parallel function calls: only the first part carries thought_signature.
                    const signature = toolUseSignatureEmitted ? undefined : block.signature;
                    if (block.signature != null) {
                        toolUseSignatureEmitted = true;
                    }
                    parts.push(new GeminiFunctionCallPart(block.name, block.input, block.id, signature));
                    break;
                }
                case "tool_result":
                    parts.push(GeminiMapper.toolResultToPart(block));
                    break;
                case "thinking":
                    parts.push(new GeminiThoughtPart(block.text, block.signature));
                    break;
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
                    blocks.push(new ThinkingBlock(part.text, { signature: thoughtSignature }));
                } else {
                    // 非 thought 正文直通为 text，不做内嵌标签清洗
                    blocks.push(new TextBlock(part.text));
                }
                continue;
            }
            const functionCall = part.functionCall;
            if (Guards.isRecord(functionCall) && typeof functionCall.name === "string") {
                const args = Guards.isRecord(functionCall.args) ? functionCall.args : {};
                const id = typeof functionCall.id === "string" && functionCall.id !== "" ? functionCall.id : `${functionCall.name}-${blocks.length}`;
                blocks.push(new ToolUseBlock(id, functionCall.name, args, { signature: thoughtSignature }));
            }
        }
        return blocks;
    },

    /**
     * nm-style: keep-public — 协议映射器入口：与 partsToBlocks / blocksToParts 同属 GeminiMapper，生产唯一调用方是 GeminiProtocolRepository，测试也直接消费 mapper；内联会把协议映射逻辑散进仓储。
     * Session history → Gemini `contents[]`.
     */
    chatMessagesToContents(messages: readonly NovelMasterChatMessage[]): Result<GeminiContent[], AppError> {
        const out: GeminiContent[] = [];

        for (const msg of messages) {
            const toolResults = msg.content.blocks.filter((b): b is ToolResultBlock => b.type === "tool_result");
            const other = msg.content.blocks.filter((b) => b.type !== "tool_result");

            const resolvable = toolResults.filter((b) => b.tool !== "" && b.toolUseId.trim() !== "");
            const orphaned = toolResults.filter((b) => b.tool === "" || b.toolUseId.trim() === "");

            if (resolvable.length > 0) {
                const synthetic = new GeminiContent("model", resolvable.map((block) => new GeminiFunctionCallPart(block.tool, {}, block.toolUseId)));
                const last = out[out.length - 1];
                let covered = false;
                if (last != null && last.role === "model") {
                    const calls = last.parts.flatMap((part): { name: string; id: string }[] => (part instanceof GeminiFunctionCallPart ? [part.functionCall] : []));
                    covered = resolvable.every((block) => calls.some((call) => call.name === block.tool && (call.id === "" || call.id === block.toolUseId || call.id === block.tool)));
                }
                if (!covered) {
                    out.push(synthetic);
                }
                out.push(new GeminiContent("user", resolvable.map((b) => GeminiMapper.toolResultToPart(b))));
            }

            if (orphaned.length > 0) {
                out.push(new GeminiContent("user", orphaned.map((b) => GeminiMapper.toolResultToPart(b))));
            }

            if (other.length > 0) {
                const parts = GeminiMapper.blocksToParts(other);
                if (!parts.ok) return Result.err(parts.error);
                out.push(new GeminiContent(msg.role === "assistant" ? "model" : "user", parts.value));
            }
        }

        // 先完成 model turn 修补，再合并相邻 user（Step A2 顺序约束）。
        // 相邻 user content 合并：parts 按序拼接，functionResponse part 前置（D2 规则，出站单向操作，不回写内部消息列表）。
        const merged: GeminiContent[] = [];
        for (const content of out) {
            const last = merged[merged.length - 1];
            const lastParts = last?.role === "user" ? last.parts : null;
            if (content.role !== "user" || lastParts == null) {
                merged.push(content);
                continue;
            }
            const both = [...lastParts, ...content.parts];
            const responses = both.filter((part) => part instanceof GeminiFunctionResponsePart);
            merged[merged.length - 1] = new GeminiContent("user", [...responses, ...both.filter((part) => !(part instanceof GeminiFunctionResponsePart))]);
        }
        return Result.ok(merged);
    }
} as const;
