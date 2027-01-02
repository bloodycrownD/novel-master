/**
 * Anthropic protocol repository (multi-block request/response, tools, streaming).
 *
 * @module domain/repository/llm-protocol/impl/anthropic/anthropic-protocol.repository
 */

import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import { HttpRequest } from "@/api/common/net/http-request.js";
import { Coerce } from "@/api/common/util/coerce.js";
import { Guards } from "@/api/common/util/guards.js";
import { LlmChatResult, LlmListModelsResult, UsageStreamEvent, type LlmStreamEvent, type LlmStreamRequest } from "@/api/model/llm/index.js";
import { StreamQueue } from "@/api/common/cancel/stream-queue.js";
import { MessageExtra } from "@/api/model/message/message-extra.js";
import type { LlmHttpClient } from "@/internal/infra/http/llm-http-client.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { LlmChatRequest } from "@/internal/domain/model/llm/llm-chat-request.js";
import type { LlmEndpoint, LlmProtocolPort } from "../../port/llm-protocol.port.js";
import type { AnthropicToolNameWire } from "@/internal/domain/model/llm/anthropic-chat-message.js";
import { LlmProtocolOutcomeMapper } from "@/internal/domain/component/llm/llm-protocol.outcome.mapper.js";
import { UsageParser } from "@/internal/domain/component/llm/usage.parser.js";
import { AnthropicChatRequestBody } from "@/internal/domain/model/llm/anthropic-chat-request-body.js";
import { AnthropicMapper } from "@/internal/domain/component/llm/anthropic/anthropic-content-mapper.js";
import { AnthropicReplyCoalescer } from "@/internal/domain/component/llm/anthropic/anthropic-reply.coalescer.js";
import { AnthropicReplyStateTracker } from "@/internal/domain/component/llm/anthropic/anthropic-reply-state.tracker.js";

const ANTHROPIC_API_VERSION = "2023-06-01";
/** 部分 Anthropic 兼容网关（DeepSeek、一些代理）只接受这个范围内的工具名。 */
const ANTHROPIC_WIRE_TOOL_NAME_PATTERN = /^[a-zA-Z0-9_-]+$/;

/** 规范工具名里有点号时换成下划线；本来就合规的原样返回。 */
function toWireToolName(canonical: string): string {
    return ANTHROPIC_WIRE_TOOL_NAME_PATTERN.test(canonical) ? canonical : canonical.replace(/\./g, "_");
}

/** 规范工具名里有会被严格网关拒绝的，才需要建一张对照表。 */
function toolsNeedWireEncoding(canonicalNames: readonly string[]): boolean {
    return canonicalNames.some((name) => !ANTHROPIC_WIRE_TOOL_NAME_PATTERN.test(name));
}

function resolveToolNameWire(req: LlmChatRequest): AnthropicToolNameWire | undefined {
    const names = new Set<string>();
    for (const tool of req.tools ?? []) {
        names.add(tool.name);
    }
    for (const message of req.history ?? []) {
        for (const block of message.content) {
            if (block.type === "tool_use") {
                names.add(block.name);
            }
        }
    }
    if (names.size > 0 && toolsNeedWireEncoding([...names])) {
        const wireToCanonical = new Map<string, string>();
        for (const canonical of names) {
            wireToCanonical.set(toWireToolName(canonical), canonical);
        }
        return {
            toWire: toWireToolName,
            fromWire: (wire) => wireToCanonical.get(wire) ?? wire,
        };
    }
    return undefined;
}

/** 发给服务商的一次请求：地址、请求头、已序列化的请求体，以及响应里回译工具名用的映射。 */
type AnthropicRequestTarget = { request: HttpRequest; toolNames: AnthropicToolNameWire | undefined };

export class AnthropicProtocolRepository implements LlmProtocolPort {
    readonly kind = "anthropic" as const;

    /** HTTP 客户端（取值属性：行体零参装配，测试经登记表 register 换假件）。 */
    private get http(): LlmHttpClient { return CoreContainer.get("llmHttpClient"); }

    listModels(endpoint: LlmEndpoint): InFlightRequest<LlmListModelsResult> {
        const url = HttpUtil.joinUrl(endpoint.baseUrl, "/v1/models");
        const request = this.http.startGetJson(new HttpRequest(url).header("x-api-key", endpoint.apiKey).header("anthropic-version", ANTHROPIC_API_VERSION).extraHeaders(endpoint.extraHeaders));
        return LlmProtocolOutcomeMapper.fromClient(request, (raw) => {
            const models: { vendorModelId: string; displayName?: string }[] = [];
            if (Guards.isRecord(raw) && Array.isArray(raw.data)) {
                for (const item of raw.data) {
                    if (!Guards.isRecord(item) || typeof item.id !== "string") {
                        continue;
                    }
                    if (typeof item.display_name === "string") {
                        models.push({ vendorModelId: item.id, displayName: item.display_name });
                    } else {
                        models.push({ vendorModelId: item.id });
                    }
                }
            }
            return Result.ok({ models });
        });
    }

    chat(req: LlmChatRequest): InFlightRequest<LlmChatResult> {
        const toolNames = resolveToolNameWire(req);
        const messages = AnthropicMapper.chatMessagesTo(req.history, toolNames);
        const url = HttpUtil.joinUrl(req.baseUrl, "/v1/messages");
        const request = new HttpRequest(url, JSON.stringify(new AnthropicChatRequestBody(req, messages, false, toolNames))).header("x-api-key", req.apiKey).header("anthropic-version", ANTHROPIC_API_VERSION).json().extraHeaders(req.extraHeaders);
        return this.chatJson({ request, toolNames });
    }

    streamChat(req: LlmChatRequest): LlmStreamRequest {
        const toolNames = resolveToolNameWire(req);
        const messages = AnthropicMapper.chatMessagesTo(req.history, toolNames);
        const url = HttpUtil.joinUrl(req.baseUrl, "/v1/messages");
        const state = new AnthropicReplyStateTracker();
        const queue = new StreamQueue<LlmStreamEvent>();
        const request = this.http.startPostSse(new HttpRequest(url, JSON.stringify(new AnthropicChatRequestBody(req, messages, true, toolNames))).header("x-api-key", req.apiKey).header("anthropic-version", ANTHROPIC_API_VERSION).json().extraHeaders(req.extraHeaders), (chunk) => AnthropicReplyCoalescer.absorb(state, chunk, queue.push, toolNames));
        const mapped = LlmProtocolOutcomeMapper.fromClient(
            request,
            () => {
                if (state.pendingLine !== "") {
                    AnthropicReplyCoalescer.absorb(state, "\n", queue.push, toolNames);
                }
                AnthropicReplyCoalescer.flushActiveBlock(state, queue.push);
                if (state.blocks.length > 0 || state.diagnostics.malformedLineCount === 0) {
                    return Result.ok(AnthropicReplyCoalescer.toResult(state, false));
                }
                return Result.err(new AppError("PROVIDER_MALFORMED_SSE", { detail: `anthropic: stream ended with no content after ${state.diagnostics.malformedLineCount} malformed SSE line(s)` }));
            },
            () => {
                // 用户主动停止：活动中的那半个块先定型交给流，已经到的用量也交出去，结果由运行循环从流里拼
                if (state.pendingLine !== "") {
                    AnthropicReplyCoalescer.absorb(state, "\n", queue.push, toolNames);
                }
                AnthropicReplyCoalescer.flushActiveBlock(state, queue.push);
                const usage = AnthropicReplyCoalescer.toResult(state, true).usage;
                if (usage != null) {
                    queue.push(new UsageStreamEvent(usage));
                }
            },
        );
        // 收尾里交出的定型块先入队，队列再关：循环取完最后一个增量才看到结束
        return { result: mapped.result.then((outcome) => { queue.close(); return outcome; }), abort: mapped.abort, next: () => queue.next() };
    }

    // nm-style: keep-local — 非流式是一条独立的请求管线，chat 只负责路由
    private chatJson(target: AnthropicRequestTarget): InFlightRequest<LlmChatResult> {
        const request = this.http.startPostJson(target.request);
        return LlmProtocolOutcomeMapper.fromClient(request, (raw) => {
            const record = Guards.isRecord(raw) ? raw : undefined;
            const blocks = record != null && Array.isArray(record.content) ? AnthropicMapper.contentToBlocks(record.content, target.toolNames) : [];
            const stopReason = Coerce.strictText(record?.stop_reason);
            const stopSequence = Coerce.strictText(record?.stop_sequence);
            let extra: MessageExtra | undefined;
            if (stopReason != null) {
                let stopRaw = stopReason;
                if (stopSequence != null) {
                    stopRaw = `${stopReason} (stop_sequence: ${JSON.stringify(stopSequence)})`;
                }
                extra = MessageExtra.builder().stopSignal(stopReason).stopRaw(stopRaw).buildOptional();
            }
            return Result.ok(new LlmChatResult({ blocks, usage: UsageParser.parse("anthropic", raw), extra }));
        });
    }
}
