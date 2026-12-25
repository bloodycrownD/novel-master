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
import { ContentBlock, ToolUseBlock } from "@/api/model/message/content-block.js";
import type { LlmHttpClient } from "@/internal/infra/http/llm-http-client.js";
import type { LlmChatRequest } from "@/internal/domain/model/llm/llm-chat-request.js";
import type { LlmEndpoint, LlmProtocolPort } from "../../port/llm-protocol.port.js";
import { LlmProtocolOutcomeMapper } from "../../../../component/llm/llm-protocol.outcome.mapper.js";
import { UsageParser } from "../../../../component/llm/usage.parser.js";
import { OpenaiSystemMessage } from "./openai-chat-message.js";
import { OpenaiChatRequestBody } from "./openai-chat-request-body.js";
import { OpenaiContentMapper } from "./openai-content-mapper.js";
import { OpenaiExtraMapper } from "./openai-extra.mapper.js";
import { OpenaiReplyState } from "./openai-reply-state.js";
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
        const mapped = OpenaiContentMapper.chatMessagesTo(req.history);
        // nm-style: keep-branch — 把上一步的错原样交还的提前返回；外层是在途请求的壳，不是 Result.err 形态
        if (!mapped.ok) {
            return { result: Promise.resolve(new Failed(mapped.error)), abort: () => {} };
        }
        const messages = mapped.value;
        if (req.system != null && req.system !== "") {
            messages.unshift(new OpenaiSystemMessage(req.system));
        }
        const body = new OpenaiChatRequestBody(req, messages);
        const url = HttpUtil.joinUrl(req.baseUrl, "/chat/completions");
        const headers = { Authorization: `Bearer ${req.apiKey}`, "Content-Type": "application/json", ...req.extraHeaders };
        if (stream) {
            const state = new OpenaiReplyState();
            // 解析器只认内容；把认出的内容写进状态、通知界面，都在这里显式做
            const absorb = (chunk: string): void => {
                const fed = OpenaiSseParser.feed(state.getPendingLine(), chunk);
                state.setPendingLine(fed.pendingLine);
                for (const piece of fed.pieces) {
                    switch (piece.kind) {
                        case "malformed_line": state.recordMalformedLine(piece.payload); break;
                        case "usage": state.setUsage(piece.usage, piece.raw); break;
                        case "finish_reason": state.setFinishReason(piece.reason); break;
                        case "refusal": state.appendRefusal(piece.text); break;
                        case "text": state.appendText(piece.text); req.onStream?.({ type: "CHAT:TEXT_DELTA", text: piece.text }); break;
                        case "thinking": state.appendThinking(piece.text); req.onStream?.({ type: "CHAT:THINKING_DELTA", text: piece.text }); break;
                        case "tool_call": {
                            state.setToolCall(piece.index, piece.id, piece.name);
                            const ready = piece.arguments === "" ? undefined : state.appendToolArguments(piece.index, piece.arguments);
                            if (ready != null) {
                                req.onStream?.({ type: "CHAT:TOOL_USE", id: ready.id, name: ready.name, input: ready.input });
                            }
                            break;
                        }
                    }
                }
            };
            const request = this.http.startPostSse({ url, headers, body: JSON.stringify(body), onChunk: absorb, providerId: "" });
            return LlmProtocolOutcomeMapper.fromClient(
                request,
                () => {
                    // 流可能在行中间结束：把最后半行补一个换行再读一遍
                    if (state.hasPendingLine()) {
                        absorb("\n");
                    }
                    const finished = state.finish(req.onStream);
                    if (finished.ok) {
                        req.onStream?.({ type: "CHAT:END", result: finished.value });
                    }
                    return finished;
                },
                () => {
                    if (state.hasPendingLine()) {
                        absorb("\n");
                    }
                    req.onStream?.({ type: "CHAT:END", result: state.finishPartial(req.onStream) });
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
                        blocks.push(new ToolUseBlock(typeof tc.id === "string" ? tc.id : "", fn.name, args.ok ? args.value : {}, { invalidArguments: args.ok ? undefined : rawArguments }));
                    }
                }
            }
            return Result.ok(new LlmChatResult({ blocks, usage: UsageParser.parse("openai", raw), extra: OpenaiExtraMapper.fromResponse(raw) }));
        });
    }
}
