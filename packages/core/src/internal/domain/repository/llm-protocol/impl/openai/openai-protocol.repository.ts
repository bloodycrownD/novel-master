/**
 * OpenAI-compatible protocol repository (Chat Completions: tools, history, system, streaming).
 *
 * @module domain/repository/llm-protocol/impl/openai/openai-protocol.repository
 */

import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Failed } from "@/api/common/errors/outcome.js";
import { LlmChatResult } from "@/api/model/llm/index.js";
import { Result } from "@/api/common/errors/result.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import { ToolArguments } from "@/api/common/net/tool-arguments.js";
import { Guards } from "@/api/common/util/guards.js";
import type { LlmListModelsResult } from "@/api/model/llm/index.js";
import type { ContentBlock } from "@/api/model/message/content-block.js";
import { TextBlocks } from "@/api/model/message/text-blocks.js";
import type { LlmHttpClient } from "@/internal/infra/http/llm-http-client.js";
import type { LlmChatRequest } from "@/internal/domain/model/llm/llm-chat-request.js";
import type { LlmEndpoint, LlmProtocolPort } from "../../port/llm-protocol.port.js";
import { LlmProtocolOutcomeMapper } from "../../../../component/llm/llm-protocol.outcome.mapper.js";
import { UsageParser } from "../../../../component/llm/usage.parser.js";
import { ThinkingBodyCodec } from "../../../../component/llm/thinking-body.codec.js";
import { OpenaiExtraMapper } from "./openai-extra.mapper.js";
import { OpenaiMapper } from "./openai-content-mapper.js";
import { OpenaiSseParser } from "./openai-sse-parser.js";

/** 纯文本捷径是否适用：没有思考、工具、系统提示，历史也全是文本块。 */
function isTextOnlyChat(req: LlmChatRequest): boolean {
    if (req.thinking != null || req.stream) {
        return false;
    }
    if (req.tools != null && req.tools.length > 0) {
        return false;
    }
    if (req.system != null && req.system !== "") {
        return false;
    }
    if (req.history != null && !req.history.every((msg) => msg.content.blocks.every((block) => block.type === "text"))) {
        return false;
    }
    return true;
}

export class OpenaiProtocolRepository implements LlmProtocolPort {
    readonly kind = "openai" as const;

    constructor(private readonly http: LlmHttpClient) {}

    listModels(endpoint: LlmEndpoint): InFlightRequest<LlmListModelsResult> {
        const url = HttpUtil.joinUrl(endpoint.baseUrl, "/models");
        const request = this.http.getJson({ url, headers: { Authorization: `Bearer ${endpoint.apiKey}`, ...endpoint.extraHeaders } });
        return LlmProtocolOutcomeMapper.fromClient(request, (raw) => {
            const models: { vendorModelId: string; displayName?: string }[] = [];
            if (Guards.isRecord(raw) && Array.isArray(raw.data)) {
                for (const item of raw.data) {
                    if (Guards.isRecord(item) && typeof item.id === "string") {
                        models.push({ vendorModelId: item.id });
                    }
                }
            }
            return Result.ok({ models });
        });
    }

    chat(req: LlmChatRequest): InFlightRequest<LlmChatResult> {
        if (isTextOnlyChat(req)) {
            // 纯文本捷径：没有思考、工具、系统提示，历史也全是文本块——整段对话压成一条 user 消息发出去。
            const url = HttpUtil.joinUrl(req.baseUrl, "/chat/completions");
            let userText = this.blocksToTextOnly(new TextBlocks(req.userContent).blocks);
            if (req.history != null && req.history.length > 0) {
                const parts: string[] = [];
                for (const msg of req.history) {
                    const text = this.blocksToTextOnly(msg.content.blocks);
                    if (!text.ok) {
                        userText = text;
                        break;
                    }
                    if (text.value !== "") {
                        parts.push(`${msg.role}: ${text.value}`);
                    }
                }
                if (userText.ok) {
                    userText = Result.ok(parts.join("\n\n"));
                }
            }
            if (userText.ok) {
                const body: Record<string, unknown> = { model: req.vendorModelId, stream: false, messages: [{ role: "user", content: userText.value }], ...(req.sampling?.protocol === "openai" ? req.sampling.openai : {}) };
                Object.assign(body, req.extraBody);
                const headers = { Authorization: `Bearer ${req.apiKey}`, "Content-Type": "application/json", ...req.extraHeaders };
                const request = this.http.postJson({ url, headers, body: JSON.stringify(body) });
                return LlmProtocolOutcomeMapper.fromClient(request, (raw) => this.chatResultFromRaw(raw));
            }
            return { result: Promise.resolve(new Failed(userText.error)), abort: () => {} };
        }
        const stream = req.stream === true;
        let messages: unknown[];
        if (req.history != null && req.history.length > 0) {
            const mapped = OpenaiMapper.chatMessagesTo(req.history);
            if (!mapped.ok) {
                return { result: Promise.resolve(new Failed(mapped.error)), abort: () => {} };
            }
            messages = this.withSystemMessage(req, mapped.value);
        } else {
            const content = this.blocksToTextOnly(new TextBlocks(req.userContent).blocks);
            if (!content.ok) {
                return { result: Promise.resolve(new Failed(content.error)), abort: () => {} };
            }
            messages = this.withSystemMessage(req, [{ role: "user", content: content.value }]);
        }
        const body: Record<string, unknown> = { model: req.vendorModelId, messages, stream };
        if (stream) {
            body.stream_options = { include_usage: true };
        }
        if (req.tools != null && req.tools.length > 0) {
            body.tools = req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } }));
            body.tool_choice = process.env.OPENAI_TOOL_CHOICE_REQUIRED === "1" ? "required" : "auto";
        }
        if (req.sampling?.protocol === "openai") {
            Object.assign(body, req.sampling.openai);
        }
        ThinkingBodyCodec.apply("openai", body, req.thinking);
        Object.assign(body, req.extraBody);
        const url = HttpUtil.joinUrl(req.baseUrl, "/chat/completions");
        const headers = { Authorization: `Bearer ${req.apiKey}`, "Content-Type": "application/json", ...req.extraHeaders };
        if (stream) {
            const parser = OpenaiSseParser.create({ onStream: req.onStream });
            const request = this.http.postSse({ url, headers, body: JSON.stringify(body), onChunk: (chunk) => parser.feed(chunk), providerId: "" });
            return LlmProtocolOutcomeMapper.fromClient(
                request,
                () => {
                    parser.finishPartial();
                    const finished = parser.finish();
                    if (!finished.ok) {
                        return Result.err(finished.error);
                    }
                    const result = new LlmChatResult(finished.value);
                    req.onStream?.({ type: "CHAT:END", result });
                    return Result.ok(result);
                },
                () => {
                    req.onStream?.({ type: "CHAT:END", result: new LlmChatResult(parser.finishPartial()) });
                },
            );
        }
        const request = this.http.postJson({ url, headers, body: JSON.stringify(body) });
        return LlmProtocolOutcomeMapper.fromClient(request, (raw) => this.chatResultFromRaw(raw));
    }

    /** 响应体 → 结果：取 `choices[0].message` 转成内容块；没有 choices 或第一条不是对象，按空回复处理。 */
    private chatResultFromRaw(raw: unknown): Result<LlmChatResult, AppError> {
        const blocks: ContentBlock[] = [];
        const first = Guards.isRecord(raw) && Array.isArray(raw.choices) && Guards.isRecord(raw.choices[0]) ? raw.choices[0] : undefined;
        if (first != null && Guards.isRecord(first.message)) {
            const message = first.message;

            const textParts: string[] = [];
            const thinkingParts: string[] = [];

            const reasoning = message.reasoning_content;
            if (typeof reasoning === "string" && reasoning !== "") {
                thinkingParts.push(reasoning);
            }

            const content = message.content;
            if (typeof content === "string" && content !== "") {
                // 字符串 content 直接进 text，不做内嵌 thinking 清洗
                textParts.push(content);
            } else if (Array.isArray(content)) {
                for (const part of content) {
                    if (Guards.isRecord(part) && part.type === "text" && typeof part.text === "string" && part.text !== "") {
                        textParts.push(part.text);
                    }
                }
            }

            blocks.push(...OpenaiMapper.blocksFromReplyStrings(textParts.join(""), thinkingParts.join("")));

            const toolCalls = message.tool_calls;
            if (Array.isArray(toolCalls)) {
                for (const tc of toolCalls) {
                    if (!Guards.isRecord(tc) || tc.type !== "function") {
                        continue;
                    }
                    const fn = tc.function;
                    if (!Guards.isRecord(fn) || typeof fn.name !== "string") {
                        continue;
                    }
                    const args = ToolArguments.tryParseJson(typeof fn.arguments === "string" ? fn.arguments : "");
                    blocks.push({
                        type: "tool_use",
                        id: typeof tc.id === "string" ? tc.id : "",
                        name: fn.name,
                        input: args.ok ? args.value : {},
                        ...(args.ok ? {} : { invalidArguments: args.raw }),
                    });
                }
            }
        }
        return Result.ok(new LlmChatResult({ blocks, usage: UsageParser.parse("openai", raw), extra: OpenaiExtraMapper.fromResponse(raw) }));
    }

    private withSystemMessage(req: LlmChatRequest, messages: unknown[]): unknown[] {
        return req.system != null && req.system !== "" ? [{ role: "system", content: req.system }, ...messages] : messages;
    }

    /** 把对话历史压成一段纯文本：每条消息一行「角色: 正文」，只接受文本块。 */
    private blocksToTextOnly(blocks: readonly ContentBlock[]): Result<string, AppError> {
        const parts: string[] = [];
        for (const block of blocks) {
            if (block.type !== "text") {
                return Result.err(new AppError("PROVIDER_UNSUPPORTED_CONTENT", { detail: `Provider does not support ${block.type} content blocks; use Anthropic or send text only` }));
            }
            parts.push(block.text);
        }
        return Result.ok(parts.join("\n\n"));
    }
}
