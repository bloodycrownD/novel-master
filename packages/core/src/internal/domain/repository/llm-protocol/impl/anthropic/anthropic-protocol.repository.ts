/**
 * Anthropic protocol repository (multi-block request/response, tools, streaming).
 *
 * @module domain/repository/llm-protocol/impl/anthropic/anthropic-protocol.repository
 */

import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import { Guards } from "@/api/common/util/guards.js";
import type { LlmListModelsResult, LlmToolDefinition } from "@/api/model/llm/index.js";
import { TextBlocks } from "@/api/model/message/text-blocks.js";
import { ANTHROPIC_SAMPLING_DEFAULTS } from "@/api/model/provider/protocol-sampling-defaults.js";
import { Result } from "@/api/common/errors/result.js";
import { LlmChatResult } from "@/api/model/llm/index.js";
import type { LlmHttpClient } from "@/internal/infra/http/llm-http-client.js";
import type { LlmChatRequest } from "@/internal/domain/model/llm/llm-chat-request.js";
import type { LlmEndpoint, LlmProtocolPort } from "../../port/llm-protocol.port.js";
import type { AnthropicToolNameWire } from "./anthropic-content-mapper.js";
import { LlmProtocolOutcomeMapper } from "../../../../component/llm/llm-protocol.outcome.mapper.js";
import { ThinkingBodyCodec } from "../../../../component/llm/thinking-body.codec.js";
import { UsageParser } from "../../../../component/llm/usage.parser.js";
import { AnthropicExtraMapper } from "./anthropic-extra.mapper.js";
import { AnthropicMapper } from "./anthropic-content-mapper.js";
import { AnthropicSseParser } from "./anthropic-sse-parser.js";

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
        for (const block of message.content.blocks) {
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

export class AnthropicProtocolRepository implements LlmProtocolPort {
    readonly kind = "anthropic" as const;

    constructor(private readonly http: LlmHttpClient) {}

    listModels(endpoint: LlmEndpoint): InFlightRequest<LlmListModelsResult> {
        const headers = { "x-api-key": endpoint.apiKey, "anthropic-version": ANTHROPIC_API_VERSION, ...endpoint.extraHeaders };
        const request = this.http.getJson({ url: HttpUtil.joinUrl(endpoint.baseUrl, "/v1/models"), headers });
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
        const stream = req.stream === true;
        let messages: unknown[];
        if (req.history != null && req.history.length > 0) {
            messages = AnthropicMapper.chatMessagesTo(req.history, toolNames);
        } else {
            messages = [{ role: "user", content: AnthropicMapper.blocksToContent(TextBlocks.of(req.userContent).blocks, toolNames) }];
        }
        const body: Record<string, unknown> = { model: req.vendorModelId, max_tokens: ANTHROPIC_SAMPLING_DEFAULTS.max_tokens, messages, stream };
        if (req.system != null && req.system !== "") {
            body.system = req.system;
        }
        if (req.tools != null && req.tools.length > 0) {
            body.tools = req.tools.map((t: LlmToolDefinition) => ({ name: toolNames?.toWire(t.name) ?? t.name, description: t.description, input_schema: t.inputSchema }));
        }
        if (req.sampling?.protocol === "anthropic") {
            const s = req.sampling.anthropic;
            if (s.temperature != null) body.temperature = s.temperature;
            if (s.top_p != null) body.top_p = s.top_p;
            if (s.top_k != null) body.top_k = s.top_k;
            if (s.max_tokens != null) body.max_tokens = s.max_tokens;
        }
        ThinkingBodyCodec.apply("anthropic", body, req.thinking);
        Object.assign(body, req.extraBody);
        const url = HttpUtil.joinUrl(req.baseUrl, "/v1/messages");
        const headers = { "x-api-key": req.apiKey, "anthropic-version": ANTHROPIC_API_VERSION, "Content-Type": "application/json", ...req.extraHeaders };
        const bodyText = JSON.stringify(body);
        if (stream) {
            const parser = AnthropicSseParser.create({ onStream: req.onStream, toolNames });
            const request = this.http.postSse({ url, headers, body: bodyText, onChunk: (chunk) => parser.feed(chunk), providerId: "" });
            return LlmProtocolOutcomeMapper.fromClient(
                request,
                () => {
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
        const request = this.http.postJson({ url, headers, body: bodyText });
        return LlmProtocolOutcomeMapper.fromClient(request, (raw) => {
            const record = raw as { content?: unknown[] };
            const blocks = AnthropicMapper.contentToBlocks(record.content ?? [], toolNames);
            const extra = AnthropicExtraMapper.fromResponse(raw);
            return Result.ok(new LlmChatResult({ blocks, usage: UsageParser.parse("anthropic", raw), extra }));
        });
    }
}
