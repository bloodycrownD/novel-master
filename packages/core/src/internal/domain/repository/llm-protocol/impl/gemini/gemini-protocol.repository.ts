/**
 * Google Gemini protocol repository (structured contents, tools, streaming via postSse).
 *
 * @module domain/repository/llm-protocol/impl/gemini/gemini-protocol.repository
 */

import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Failed } from "@/api/common/errors/outcome.js";
import { Result } from "@/api/common/errors/result.js";
import { BlockEndStreamEvent, LlmChatResult, type LlmStreamEvent, type LlmStreamRequest } from "@/api/model/llm/index.js";
import { StreamQueue } from "@/api/common/cancel/stream-queue.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import { HttpRequest } from "@/api/common/net/http-request.js";
import { Coerce } from "@/api/common/util/coerce.js";
import { Guards } from "@/api/common/util/guards.js";
import type { LlmListModelsResult } from "@/api/model/llm/index.js";
import { ContentBlock, TextBlock, ThinkingBlock } from "@/api/model/message/content-block.js";
import type { LlmHttpClient } from "@/internal/infra/http/llm-http-client.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { LlmChatRequest } from "@/internal/domain/model/llm/llm-chat-request.js";
import type { LlmEndpoint, LlmProtocolPort } from "../../port/llm-protocol.port.js";
import { LlmProtocolOutcomeMapper } from "@/internal/domain/component/llm/llm-protocol.outcome.mapper.js";
import { StreamPartialBlocksBuilder } from "@/internal/domain/component/llm/stream-partial-blocks.builder.js";
import { UsageParser } from "@/internal/domain/component/llm/usage.parser.js";
import { GeminiChatRequestBody } from "@/internal/domain/model/llm/gemini-chat-request-body.js";
import { GeminiExtraMapper } from "@/internal/domain/component/llm/gemini/gemini-extra.mapper.js";
import { GeminiMapper } from "@/internal/domain/component/llm/gemini/gemini-content-mapper.js";
import { GeminiReplyCoalescer } from "@/internal/domain/component/llm/gemini/gemini-reply.coalescer.js";
import { GeminiReplyStateTracker } from "@/internal/domain/component/llm/gemini/gemini-reply-state.tracker.js";

/** 发给服务商的一次请求：地址、请求头、已序列化的请求体。 */


export class GeminiProtocolRepository implements LlmProtocolPort {
    readonly kind = "gemini" as const;

    /** HTTP 客户端（取值属性：行体零参装配，测试经登记表 register 换假件）。 */
    private get http(): LlmHttpClient { return CoreContainer.get("llmHttpClient"); }

    listModels(endpoint: LlmEndpoint): InFlightRequest<LlmListModelsResult> {
        const url = `${HttpUtil.joinUrl(endpoint.baseUrl, "/models")}?key=${encodeURIComponent(endpoint.apiKey)}`;
        const request = this.http.startGetJson(new HttpRequest(url).extraHeaders(endpoint.extraHeaders));
        return LlmProtocolOutcomeMapper.fromClient(request, (raw) => {
            const models: { vendorModelId: string; displayName?: string }[] = [];
            if (Guards.isRecord(raw) && Array.isArray(raw.models)) {
                for (const item of raw.models) {
                    if (!Guards.isRecord(item) || typeof item.name !== "string") {
                        continue;
                    }
                    // 名字形如 "models/gemini-x"，只取最后一段
                    const slash = item.name.lastIndexOf("/");
                    const vendorModelId = slash < 0 ? item.name : item.name.slice(slash + 1);
                    if (typeof item.displayName === "string") {
                        models.push({ vendorModelId, displayName: item.displayName });
                    } else {
                        models.push({ vendorModelId });
                    }
                }
            }
            return Result.ok({ models });
        });
    }

    chat(req: LlmChatRequest): InFlightRequest<LlmChatResult> {
        const contents = GeminiMapper.chatMessagesToContents(req.history);
        // nm-style: keep-branch — 把上一步的错原样交还的提前返回；外层是在途请求的壳，不是 Result.err 形态
        if (!contents.ok) {
            return { result: Promise.resolve(new Failed(contents.error)), abort: () => {} };
        }
        const url = `${HttpUtil.joinUrl(req.baseUrl, `/models/${encodeURIComponent(req.vendorModelId)}:generateContent`)}?key=${encodeURIComponent(req.apiKey)}`;
        return this.chatJson(new HttpRequest(url, JSON.stringify(new GeminiChatRequestBody(req, contents.value))).json().extraHeaders(req.extraHeaders));
    }

    streamChat(req: LlmChatRequest): LlmStreamRequest {
        const contents = GeminiMapper.chatMessagesToContents(req.history);
        // nm-style: keep-branch — 把上一步的错原样交还的提前返回；外层是在途请求的壳，不是 Result.err 形态
        if (!contents.ok) {
            return { result: Promise.resolve(new Failed(contents.error)), abort: () => {}, next: () => Promise.resolve({ done: true, value: undefined as never }) };
        }
        // 流式走 streamGenerateContent，加 alt=sse 让服务端按 SSE 回
        const url = `${HttpUtil.joinUrl(req.baseUrl, `/models/${encodeURIComponent(req.vendorModelId)}:streamGenerateContent`)}?key=${encodeURIComponent(req.apiKey)}&alt=sse`;
        const state = new GeminiReplyStateTracker();
        const queue = new StreamQueue<LlmStreamEvent>();
        const request = this.http.startPostSse(new HttpRequest(url, JSON.stringify(new GeminiChatRequestBody(req, contents.value))).json().extraHeaders(req.extraHeaders), (chunk) => GeminiReplyCoalescer.absorb(state, chunk, queue.push));
        const mapped = LlmProtocolOutcomeMapper.fromClient(
            request,
            () => {
                // 流可能在行中间结束：把最后半行补一个换行再读一遍
                if (state.pendingLine !== "") {
                    GeminiReplyCoalescer.absorb(state, "\n", queue.push);
                }
                const text = state.text;
                const thinking = state.thinking;
                const blocks: ContentBlock[] = [];
                // 块索引是它在结果里的位置：思考 0、正文 1、第 n 个函数调用 2+n（缺的空着）。定型时把同一个块交给流，流里的块与结果同源。
                if (thinking !== "" || state.signature != null) {
                    const block = new ThinkingBlock(thinking, { signature: state.signature });
                    blocks.push(block);
                    queue.push(new BlockEndStreamEvent(0, block));
                }
                if (text !== "") {
                    const block = new TextBlock(text);
                    blocks.push(block);
                    queue.push(new BlockEndStreamEvent(1, block));
                }
                if (blocks.length > 0 || state.functionCalls.size > 0 || state.diagnostics.malformedLineCount === 0) {
                    return Result.ok(GeminiReplyCoalescer.toResult(state, blocks, queue.push, false));
                }
                return Result.err(new AppError("PROVIDER_MALFORMED_SSE", { detail: `gemini: stream ended with no content after ${state.diagnostics.malformedLineCount} malformed SSE line(s)` }));
            },
            () => {
                if (state.pendingLine !== "") {
                    GeminiReplyCoalescer.absorb(state, "\n", queue.push);
                }
                // 用户主动停止：攒到多少算多少；攒下的块连同带签名的工具调用一起交给流，结果由运行循环从流里拼
                GeminiReplyCoalescer.toResult(state, StreamPartialBlocksBuilder.build({ text: state.text, thinking: state.thinking, signature: state.signature }, queue.push), queue.push, true);
            },
        );
        // 收尾里交出的定型块先入队，队列再关：循环取完最后一个增量才看到结束
        return { result: mapped.result.then((outcome) => { queue.close(); return outcome; }), abort: mapped.abort, next: () => queue.next() };
    }

    // nm-style: keep-local — 非流式是一条独立的请求管线，chat 只负责路由
    private chatJson(target: HttpRequest): InFlightRequest<LlmChatResult> {
        const request = this.http.startPostJson(target);
        return LlmProtocolOutcomeMapper.fromClient(request, (raw) => {
            // 第一个候选者没有 parts 数组按空回复处理
            const candidates = Guards.isRecord(raw) ? raw.candidates : undefined;
            const first = Array.isArray(candidates) ? candidates[0] : undefined;
            const firstRecord = first != null && Guards.isRecord(first) ? first : undefined;
            const content = firstRecord?.content;
            const blocks = Guards.isRecord(content) && Array.isArray(content.parts) ? GeminiMapper.partsToBlocks(content.parts) : [];
            const promptFeedback = Guards.isRecord(raw) && Guards.isRecord(raw.promptFeedback) ? raw.promptFeedback : undefined;
            const usageMetadata = Guards.isRecord(raw) && Guards.isRecord(raw.usageMetadata) ? raw.usageMetadata : undefined;
            const thoughtsTokenCount = usageMetadata == null ? null : Coerce.strictNonNegativeNumber(usageMetadata.thoughtsTokenCount);
            const extra = GeminiExtraMapper.build({
                finishReason: Coerce.strictText(firstRecord?.finishReason),
                finishMessage: Coerce.strictText(firstRecord?.finishMessage),
                blockReason: Coerce.strictText(promptFeedback?.blockReason),
                candidateSafetyRatings: firstRecord?.safetyRatings,
                promptFeedbackSafetyRatings: promptFeedback?.safetyRatings,
                thoughtsTokenCount,
            });
            return Result.ok(new LlmChatResult({ blocks, usage: UsageParser.parse("gemini", raw), extra }));
        });
    }
}
