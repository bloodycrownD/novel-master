/**
 * OpenAI-compatible protocol repository (Chat Completions: tools, history, system, streaming).
 *
 * @module domain/repository/llm-protocol/impl/openai/openai-protocol.repository
 */

import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Cancelled, Completed, Failed } from "@/api/common/errors/outcome.js";
import { Result } from "@/api/common/errors/result.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import type { LlmChatResult, LlmListModelsResult } from "@/api/model/llm/index.js";
import type { ContentBlock } from "@/api/model/message/content-block.js";
import { TextBlocks } from "@/api/model/message/text-blocks.js";
import { MessageBodyText } from "@/internal/domain/component/message/message-body-text-formatter.js";
import type { LlmHttpClient } from "@/internal/infra/http/llm-http-client.js";
import type { LlmChatRequest } from "@/internal/domain/model/llm/llm-chat-request.js";
import type { LlmEndpoint, LlmProtocolPort } from "../../port/llm-protocol.port.js";
import { LlmProtocolOutcomeMapper } from "../../../../component/llm/llm-protocol.outcome.mapper.js";
import { UsageParser } from "../../../../component/llm/usage.parser.js";
import { ThinkingBodyCodec } from "../../../../component/llm/thinking-body.codec.js";
import { OpenaiExtraMapper } from "./openai-extra.mapper.js";
import { OpenaiMapper } from "./openai-content-mapper.js";
import { OpenaiSseParser } from "./openai-sse-parser.js";

export class OpenaiProtocolRepository implements LlmProtocolPort {
    readonly kind = "openai" as const;

    constructor(private readonly http: LlmHttpClient) {}

    listModels(endpoint: LlmEndpoint): InFlightRequest<LlmListModelsResult> {
        const url = HttpUtil.joinUrl(endpoint.baseUrl, "/models");
        const request = this.http.getJson({ url, headers: { Authorization: `Bearer ${endpoint.apiKey}`, ...endpoint.extraHeaders } });
        return LlmProtocolOutcomeMapper.fromClientResult(request, (raw) => {
            const data = raw as { data?: Array<{ id?: string }> };
            const models = (data.data ?? []).filter((m) => typeof m.id === "string").map((m) => ({ vendorModelId: m.id! }));
            return { models };
        });
    }

    chat(req: LlmChatRequest): InFlightRequest<LlmChatResult> {
        const textOnlyHistory = (req.history ?? []).every((msg) => msg.content.blocks.every((block) => block.type === "text"));
        if (req.thinking == null && !req.stream && (req.tools == null || req.tools.length === 0) && (req.system == null || req.system === "") && (req.history == null || textOnlyHistory)) {
            // 纯文本捷径：没有思考、工具、系统提示，历史也全是文本块——整段对话压成一条 user 消息发出去。
            const url = HttpUtil.joinUrl(req.baseUrl, "/chat/completions");
            let userText = this.blocksToTextOnly(TextBlocks.of(req.userContent).blocks);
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
            if (!userText.ok) {
                return LlmProtocolOutcomeMapper.failed(userText.error);
            }
            const body: Record<string, unknown> = { model: req.vendorModelId, stream: false, messages: [{ role: "user", content: userText.value }], ...(req.sampling?.protocol === "openai" ? req.sampling.openai : {}) };
            ThinkingBodyCodec.apply("openai", body, req.thinking);
            Object.assign(body, req.extraBody);
            const headers = { Authorization: `Bearer ${req.apiKey}`, "Content-Type": "application/json", ...req.extraHeaders };
            const request = this.http.postJson({ url, headers, body: JSON.stringify(body) });
            return LlmProtocolOutcomeMapper.fromClientResult(request, (raw) => this.chatResultFromRaw(raw));
        }
        const stream = req.stream === true;
        const body = this.buildBody(req, stream);
        if (!body.ok) {
            return LlmProtocolOutcomeMapper.failed(body.error);
        }
        const url = HttpUtil.joinUrl(req.baseUrl, "/chat/completions");
        const headers = { Authorization: `Bearer ${req.apiKey}`, "Content-Type": "application/json", ...req.extraHeaders };
        if (stream) {
            const parser = OpenaiSseParser.create({ onStream: req.onStream });
            const request = this.http.postSse({ url, headers, body: JSON.stringify(body.value), onChunk: (chunk) => parser.feed(chunk), providerId: "" });
            return LlmProtocolOutcomeMapper.fromClientOutcome(
                request,
                (posted) => {
                    if (!posted.ok) {
                        return new Failed(posted.error);
                    }
                    parser.finishPartial();
                    const finished = parser.finish();
                    if (!finished.ok) {
                        return new Failed(finished.error);
                    }
                    const result = LlmProtocolOutcomeMapper.chatResult(finished.value);
                    req.onStream?.({ type: "CHAT:END", result });
                    return new Completed(result);
                },
                (reason) => {
                    const result = LlmProtocolOutcomeMapper.chatResult(parser.finishPartial());
                    req.onStream?.({ type: "CHAT:END", result });
                    return new Cancelled(reason);
                },
            );
        }
        const request = this.http.postJson({ url, headers, body: JSON.stringify(body.value) });
        return LlmProtocolOutcomeMapper.fromClientResult(request, (raw) => this.chatResultFromRaw(raw));
    }

    private chatResultFromRaw(raw: unknown): LlmChatResult {
        const record = raw as { choices?: Array<{ message?: unknown }> };
        const blocks = OpenaiMapper.choiceToBlocks(record.choices?.[0]?.message ?? {});
        const extra = OpenaiExtraMapper.fromResponse(raw);
        return { assistantText: MessageBodyText.fromBlocks(blocks), blocks, usage: UsageParser.parse("openai", raw), ...(extra != null ? { extra } : {}) };
    }

    private withSystemMessage(req: LlmChatRequest, messages: unknown[]): unknown[] {
        return req.system != null && req.system !== "" ? [{ role: "system", content: req.system }, ...messages] : messages;
    }

    private buildBody(req: LlmChatRequest, stream: boolean): Result<Record<string, unknown>, AppError> {
        let messages: unknown[];
        if (req.history != null && req.history.length > 0) {
            const mapped = OpenaiMapper.chatMessagesTo(req.history);
            if (!mapped.ok) {
                return Result.err(mapped.error);
            }
            messages = this.withSystemMessage(req, mapped.value);
        } else {
            const content = this.blocksToTextOnly(TextBlocks.of(req.userContent).blocks);
            if (!content.ok) {
                return Result.err(content.error);
            }
            messages = this.withSystemMessage(req, [{ role: "user", content: content.value }]);
        }
        const body: Record<string, unknown> = {
            model: req.vendorModelId,
            messages,
            stream,
        };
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
        return Result.ok(body);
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
