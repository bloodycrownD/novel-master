/**
 * OpenAI-compatible protocol repository (Chat Completions: tools, history, system, streaming).
 *
 * @module domain/repository/llm-protocol/impl/openai/openai-protocol.repository
 */

import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { Failed } from "@/api/common/errors/outcome.js";
import { LlmChatResult } from "@/api/model/llm/index.js";
import { Result } from "@/api/common/errors/result.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import { ToolArguments } from "@/api/common/net/tool-arguments.js";
import { Guards } from "@/api/common/util/guards.js";
import type { LlmListModelsResult } from "@/api/model/llm/index.js";
import type { ContentBlock } from "@/api/model/message/content-block.js";
import type { LlmHttpClient } from "@/internal/infra/http/llm-http-client.js";
import type { LlmChatRequest } from "@/internal/domain/model/llm/llm-chat-request.js";
import type { LlmEndpoint, LlmProtocolPort } from "../../port/llm-protocol.port.js";
import { LlmProtocolOutcomeMapper } from "../../../../component/llm/llm-protocol.outcome.mapper.js";
import { UsageParser } from "../../../../component/llm/usage.parser.js";
import { ThinkingBodyCodec } from "../../../../component/llm/thinking-body.codec.js";
import { OpenaiExtraMapper } from "./openai-extra.mapper.js";
import { OpenaiContentMapper } from "./openai-content-mapper.js";
import type { OpenaiChatMessage } from "./openai-chat-message.js";
import { OpenaiSseParser } from "./openai-sse-parser.js";

export class OpenaiProtocolRepository implements LlmProtocolPort {
    readonly kind = "openai" as const;

    constructor(private readonly http: LlmHttpClient) {}

    listModels(endpoint: LlmEndpoint): InFlightRequest<LlmListModelsResult> {
        const url = HttpUtil.joinUrl(endpoint.baseUrl, "/models");
        const request = this.http.startGetJson({ url, headers: { Authorization: `Bearer ${endpoint.apiKey}`, ...endpoint.extraHeaders } });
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
        const stream = req.stream === true;
        let messages: OpenaiChatMessage[];
        if (req.history != null && req.history.length > 0) {
            const mapped = OpenaiContentMapper.chatMessagesTo(req.history);
            if (!mapped.ok) {
                return { result: Promise.resolve(new Failed(mapped.error)), abort: () => {} };
            }
            messages = this.withSystemMessage(req, mapped.value);
        } else {
            messages = this.withSystemMessage(req, [{ role: "user", content: req.userContent }]);
        }
        const body: Record<string, unknown> = { model: req.vendorModelId, messages, stream };
        if (stream) {
            body.stream_options = { include_usage: true };
        }
        if (req.tools != null && req.tools.length > 0) {
            body.tools = req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } }));
            body.tool_choice = "auto";
        }
        if (req.sampling?.protocol === "openai") {
            Object.assign(body, req.sampling.openai);
        }
        ThinkingBodyCodec.apply("openai", body, req.thinking);
        Object.assign(body, req.extraBody);
        const url = HttpUtil.joinUrl(req.baseUrl, "/chat/completions");
        const headers = { Authorization: `Bearer ${req.apiKey}`, "Content-Type": "application/json", ...req.extraHeaders };
        if (stream) {
            const parser = new OpenaiSseParser({ onStream: req.onStream });
            const request = this.http.startPostSse({ url, headers, body: JSON.stringify(body), onChunk: (chunk) => parser.feed(chunk), providerId: "" });
            return LlmProtocolOutcomeMapper.fromClient(
                request,
                () => {
                    // 先按宽松口径收一次尾：把已经累积、还没发出去的工具调用事件发掉；再严格收尾
                    parser.finishPartial();
                    const finished = parser.finish();
                    if (finished.ok) {
                        req.onStream?.({ type: "CHAT:END", result: finished.value });
                    }
                    return finished;
                },
                () => {
                    req.onStream?.({ type: "CHAT:END", result: parser.finishPartial() });
                },
            );
        }
        const request = this.http.startPostJson({ url, headers, body: JSON.stringify(body) });
        return LlmProtocolOutcomeMapper.fromClient(request, (raw) => {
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

                blocks.push(...OpenaiContentMapper.blocksFromReplyStrings(textParts.join(""), thinkingParts.join("")));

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
                        const rawArguments = typeof fn.arguments === "string" ? fn.arguments : "";
                        const args = ToolArguments.parse(rawArguments);
                        blocks.push({
                            type: "tool_use",
                            id: typeof tc.id === "string" ? tc.id : "",
                            name: fn.name,
                            input: args.ok ? args.value : {},
                            ...(args.ok ? {} : { invalidArguments: rawArguments }),
                        });
                    }
                }
            }
            return Result.ok(new LlmChatResult({ blocks, usage: UsageParser.parse("openai", raw), extra: OpenaiExtraMapper.fromResponse(raw) }));
        });
    }

    /** 系统提示非空时放在最前面。 */
    private withSystemMessage(req: LlmChatRequest, messages: OpenaiChatMessage[]): OpenaiChatMessage[] {
        return req.system != null && req.system !== "" ? [{ role: "system", content: req.system }, ...messages] : messages;
    }
}
