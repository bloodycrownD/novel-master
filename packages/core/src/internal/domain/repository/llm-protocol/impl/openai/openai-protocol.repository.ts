/**
 * OpenAI-compatible protocol repository (Chat Completions: tools, history, system, streaming).
 *
 * @module domain/repository/llm-protocol/impl/openai/openai-protocol.repository
 */

import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Failed } from "@/api/common/errors/outcome.js";
import { BlockEndStreamEvent, LlmChatResult, type LlmStreamEvent, type LlmStreamRequest } from "@/api/model/llm/index.js";
import { StreamQueue } from "@/api/common/cancel/stream-queue.js";
import { Result } from "@/api/common/errors/result.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import { HttpRequest } from "@/api/common/net/http-request.js";
import { ToolArguments } from "@/api/common/net/tool-arguments.js";
import { Coerce } from "@/api/common/util/coerce.js";
import { Guards } from "@/api/common/util/guards.js";
import type { LlmListModelsResult } from "@/api/model/llm/index.js";
import { ContentBlock, TextBlock, ThinkingBlock, ToolUseBlock } from "@/api/model/message/content-block.js";
import { MessageExtra } from "@/api/model/message/message-extra.js";
import type { LlmHttpClient } from "@/internal/infra/http/llm-http-client.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { LlmChatRequest } from "@/internal/domain/model/llm/llm-chat-request.js";
import type { LlmEndpoint, LlmProtocolPort } from "../../port/llm-protocol.port.js";
import { LlmProtocolOutcomeMapper } from "@/internal/domain/component/llm/llm-protocol.outcome.mapper.js";
import { StreamPartialBlocksBuilder } from "@/internal/domain/component/llm/stream-partial-blocks.builder.js";
import { UsageParser } from "@/internal/domain/component/llm/usage.parser.js";
import { OpenaiSystemMessage } from "@/internal/domain/model/llm/openai-chat-message.js";
import { OpenaiChatRequestBody } from "@/internal/domain/model/llm/openai-chat-request-body.js";
import { OpenaiContentMapper } from "@/internal/domain/component/llm/openai/openai-content-mapper.js";
import { OpenaiReplyCoalescer } from "@/internal/domain/component/llm/openai/openai-reply.coalescer.js";
import { OpenaiReplyStateTracker } from "@/internal/domain/component/llm/openai/openai-reply-state.tracker.js";

export class OpenaiProtocolRepository implements LlmProtocolPort {
    readonly kind = "openai" as const;

    /** HTTP 客户端（取值属性：行体零参装配，测试经登记表 register 换假件）。 */
    private get http(): LlmHttpClient { return CoreContainer.get("llmHttpClient"); }

    listModels(endpoint: LlmEndpoint): InFlightRequest<LlmListModelsResult> {
        const url = HttpUtil.joinUrl(endpoint.baseUrl, "/models");
        const request = this.http.startGetJson(new HttpRequest(url).header("Authorization", `Bearer ${endpoint.apiKey}`).extraHeaders(endpoint.extraHeaders));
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
        const contents = OpenaiContentMapper.chatMessagesTo(req.history);
        // nm-style: keep-branch — 把上一步的错原样交还的提前返回；外层是在途请求的壳，不是 Result.err 形态
        if (!contents.ok) {
            return { result: Promise.resolve(new Failed(contents.error)), abort: () => {} };
        }
        const messages = contents.value;
        if (req.system != null && req.system !== "") {
            messages.unshift(new OpenaiSystemMessage(req.system));
        }
        const url = HttpUtil.joinUrl(req.baseUrl, "/chat/completions");
        return this.chatJson(new HttpRequest(url, JSON.stringify(new OpenaiChatRequestBody(req, messages, false))).header("Authorization", `Bearer ${req.apiKey}`).json().extraHeaders(req.extraHeaders));
    }

    streamChat(req: LlmChatRequest): LlmStreamRequest {
        const contents = OpenaiContentMapper.chatMessagesTo(req.history);
        // nm-style: keep-branch — 把上一步的错原样交还的提前返回；外层是在途请求的壳，不是 Result.err 形态
        if (!contents.ok) {
            return { result: Promise.resolve(new Failed(contents.error)), abort: () => {}, next: () => Promise.resolve({ done: true, value: undefined as never }) };
        }
        const messages = contents.value;
        if (req.system != null && req.system !== "") {
            messages.unshift(new OpenaiSystemMessage(req.system));
        }
        const url = HttpUtil.joinUrl(req.baseUrl, "/chat/completions");
        const state = new OpenaiReplyStateTracker();
        const queue = new StreamQueue<LlmStreamEvent>();
        const request = this.http.startPostSse(new HttpRequest(url, JSON.stringify(new OpenaiChatRequestBody(req, messages, true))).header("Authorization", `Bearer ${req.apiKey}`).json().extraHeaders(req.extraHeaders), (chunk) => OpenaiReplyCoalescer.absorb(state, chunk, queue.push));
        const mapped = LlmProtocolOutcomeMapper.fromClient(
            request,
            () => {
                // 流可能在行中间结束：把最后半行补一个换行再读一遍
                if (state.pendingLine !== "") {
                    OpenaiReplyCoalescer.absorb(state, "\n", queue.push);
                }
                const text = state.text;
                const thinking = state.thinking;
                const blocks: ContentBlock[] = [];
                // 块索引是它在结果里的位置：思考 0、正文 1、第 n 个工具调用 2+n（缺的空着）。定型时把同一个块交给流，流里的块与结果同源。
                if (thinking.trim() !== "") {
                    const block = new ThinkingBlock(thinking);
                    blocks.push(block);
                    queue.push(new BlockEndStreamEvent(0, block));
                }
                if (text.trim() !== "") {
                    const block = new TextBlock(text);
                    blocks.push(block);
                    queue.push(new BlockEndStreamEvent(1, block));
                }
                // 一个内容块都没有、却遇到过坏行，说明服务商返回的是一条坏流
                if (blocks.length > 0 || state.diagnostics.malformedLineCount === 0) {
                    return Result.ok(OpenaiReplyCoalescer.toResult(state, blocks, queue.push, false));
                }
                return Result.err(new AppError("PROVIDER_MALFORMED_SSE", { detail: `openai: stream ended with no content after ${state.diagnostics.malformedLineCount} malformed SSE line(s)` }));
            },
            () => {
                if (state.pendingLine !== "") {
                    OpenaiReplyCoalescer.absorb(state, "\n", queue.push);
                }
                // 用户主动停止：不校验，攒到多少算多少；攒下的块连同工具调用一起交给流，结果由运行循环从流里拼
                OpenaiReplyCoalescer.toResult(state, StreamPartialBlocksBuilder.build({ text: state.text, thinking: state.thinking }, queue.push), queue.push, true);
            },
        );
        // 收尾里交出的定型块先入队，队列再关：循环取完最后一个增量才看到结束
        return { result: mapped.result.then((outcome) => { queue.close(); return outcome; }), abort: mapped.abort, next: () => queue.next() };
    }

    // nm-style: keep-local — 非流式是一条独立的请求管线，chat 只负责路由
    private chatJson(target: HttpRequest): InFlightRequest<LlmChatResult> {
        const request = this.http.startPostJson(target);
        return LlmProtocolOutcomeMapper.fromClient(request, (raw) => {
            const blocks: ContentBlock[] = [];
            const first = Guards.isRecord(raw) && Array.isArray(raw.choices) && Guards.isRecord(raw.choices[0]) ? raw.choices[0] : undefined;
            const message = first != null && Guards.isRecord(first.message) ? first.message : undefined;
            if (message != null) {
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

                const text = textParts.join("");
                const thinking = thinkingParts.join("");
                if (thinking.trim() !== "") {
                    blocks.push(new ThinkingBlock(thinking));
                }
                if (text.trim() !== "") {
                    blocks.push(new TextBlock(text));
                }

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
            const finishReason = Coerce.strictText(first?.finish_reason);
            const refusal = Coerce.strictText(message?.refusal);
            const usage = Guards.isRecord(raw) && Guards.isRecord(raw.usage) ? raw.usage : undefined;
            const details = Guards.isRecord(usage?.completion_tokens_details) ? usage.completion_tokens_details : undefined;
            const extra = MessageExtra.builder()
                .stopSignal(finishReason)
                .stopRaw(finishReason)
                .reasoningTokens(Coerce.strictNonNegativeNumber(details?.reasoning_tokens))
                .cacheHitTokens(Coerce.strictNonNegativeNumber(usage?.prompt_cache_hit_tokens))
                .cacheMissTokens(Coerce.strictNonNegativeNumber(usage?.prompt_cache_miss_tokens));
            if (refusal != null && refusal !== "") {
                extra.refusal(refusal);
            }
            return Result.ok(new LlmChatResult({ blocks, usage: UsageParser.parse("openai", raw), extra: extra.buildOptional() }));
        });
    }
}
