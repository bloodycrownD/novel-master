/**
 * Google Gemini protocol repository (structured contents, tools, streaming via postSse).
 *
 * @module domain/repository/llm-protocol/impl/gemini/gemini-protocol.repository
 */

import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { Failed } from "@/api/common/errors/outcome.js";
import { LlmChatResult } from "@/api/model/llm/index.js";
import { Result } from "@/api/common/errors/result.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import { Guards } from "@/api/common/util/guards.js";
import type { LlmListModelsResult } from "@/api/model/llm/index.js";
import { TextBlocks } from "@/api/model/message/text-blocks.js";
import type { LlmHttpClient } from "@/internal/infra/http/llm-http-client.js";
import type { LlmChatRequest } from "@/internal/domain/model/llm/llm-chat-request.js";
import type { LlmEndpoint, LlmProtocolPort } from "../../port/llm-protocol.port.js";
import { LlmProtocolOutcomeMapper } from "../../../../component/llm/llm-protocol.outcome.mapper.js";
import { ThinkingBodyCodec } from "../../../../component/llm/thinking-body.codec.js";
import { UsageParser } from "../../../../component/llm/usage.parser.js";
import { GeminiExtraMapper } from "./gemini-extra.mapper.js";
import { GeminiMapper } from "./gemini-content-mapper.js";
import { GeminiSseParser } from "./gemini-sse-parser.js";

export class GeminiProtocolRepository implements LlmProtocolPort {
    readonly kind = "gemini" as const;

    constructor(private readonly http: LlmHttpClient) {}

    listModels(endpoint: LlmEndpoint): InFlightRequest<LlmListModelsResult> {
        const url = `${HttpUtil.joinUrl(endpoint.baseUrl, "/models")}?key=${encodeURIComponent(endpoint.apiKey)}`;
        const request = this.http.getJson({ url, headers: { ...endpoint.extraHeaders } });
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
        let contents: unknown[];
        if (req.history != null && req.history.length > 0) {
            const mapped = GeminiMapper.chatMessagesToContents(req.history);
            if (!mapped.ok) {
                return { result: Promise.resolve(new Failed(mapped.error)), abort: () => {} };
            }
            contents = mapped.value;
        } else {
            const parts = GeminiMapper.blocksToParts(new TextBlocks(req.userContent).blocks);
            if (!parts.ok) {
                return { result: Promise.resolve(new Failed(parts.error)), abort: () => {} };
            }
            contents = [{ role: "user", parts: parts.value }];
        }
        const body: Record<string, unknown> = { contents };
        if (req.system != null && req.system !== "") {
            body.systemInstruction = { parts: [{ text: req.system }] };
        }
        if (req.tools != null && req.tools.length > 0) {
            body.tools = GeminiMapper.toolsToFunctionDeclarations(req.tools);
        }
        if (req.sampling?.protocol === "gemini") {
            body.generationConfig = { ...req.sampling.gemini };
        }
        ThinkingBodyCodec.apply("gemini", body, req.thinking);
        Object.assign(body, req.extraBody);
        const stream = req.stream === true;
        const action = stream ? "streamGenerateContent" : "generateContent";
        const url = `${HttpUtil.joinUrl(req.baseUrl, `/models/${encodeURIComponent(req.vendorModelId)}:${action}`)}?key=${encodeURIComponent(req.apiKey)}${stream ? "&alt=sse" : ""}`;
        const headers = { "Content-Type": "application/json", ...req.extraHeaders };
        if (stream) {
            const parser = GeminiSseParser.create({ onStream: req.onStream });
            const request = this.http.postSse({ url, headers, body: JSON.stringify(body), onChunk: (chunk) => parser.feed(chunk), providerId: "" });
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
        const request = this.http.postJson({ url, headers, body: JSON.stringify(body) });
        return LlmProtocolOutcomeMapper.fromClient(request, (raw) => {
            // 第一个候选者没有 parts 数组按空回复处理
            const first = Guards.isRecord(raw) && Array.isArray(raw.candidates) ? raw.candidates[0] : undefined;
            const content = first != null && Guards.isRecord(first) ? first.content : undefined;
            const blocks = Guards.isRecord(content) && Array.isArray(content.parts) ? GeminiMapper.partsToBlocks(content.parts) : [];
            const extra = GeminiExtraMapper.fromResponse(raw);
            return Result.ok(new LlmChatResult({ blocks, usage: UsageParser.parse("gemini", raw), extra }));
        });
    }
}
