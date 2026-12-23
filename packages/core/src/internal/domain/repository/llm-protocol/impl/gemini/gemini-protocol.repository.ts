/**
 * Google Gemini protocol repository (structured contents, tools, streaming via postSse).
 *
 * @module domain/repository/llm-protocol/impl/gemini/gemini-protocol.repository
 */

import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Cancelled, Completed, Failed } from "@/api/common/errors/outcome.js";
import { Result } from "@/api/common/errors/result.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import type { LlmChatResult, LlmListModelsResult } from "@/api/model/llm/index.js";
import { TextBlocks } from "@/api/model/message/text-blocks.js";
import { MessageBodyText } from "@/internal/domain/component/message/message-body-text-formatter.js";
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
        return LlmProtocolOutcomeMapper.fromClientResult(request, (raw) => {
            const data = raw as { models?: Array<{ name?: string; displayName?: string }> };
            const models = (data.models ?? [])
                .filter((m) => typeof m.name === "string")
                .map((m) => {
                    const name = m.name!;
                    const vendorModelId = name.includes("/") ? name.split("/").pop()! : name;
                    return {
                        vendorModelId,
                        displayName: typeof m.displayName === "string" ? m.displayName : undefined,
                    };
                });
            return { models };
        });
    }

    chat(req: LlmChatRequest): InFlightRequest<LlmChatResult> {
        return req.stream ? this.chatStream(req) : this.chatJson(req);
    }

    private chatStream(req: LlmChatRequest): InFlightRequest<LlmChatResult> {
        const body = this.buildRequestBody(req);
        if (!body.ok) {
            const failure: InFlightRequest<LlmChatResult> = LlmProtocolOutcomeMapper.failed(body.error);
            return failure;
        }
        const url = this.modelUrl(req, "streamGenerateContent");
        const headers = { "Content-Type": "application/json", ...req.extraHeaders };
        const parser = GeminiSseParser.create({ onStream: req.onStream });
        const request = this.http.postSse({ url, headers, body: JSON.stringify(body.value), onChunk: (chunk) => parser.feed(chunk), providerId: "" });
        return LlmProtocolOutcomeMapper.fromClientOutcome(
            request,
            (posted) => {
                if (!posted.ok) {
                    return new Failed(posted.error);
                }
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

    private chatJson(req: LlmChatRequest): InFlightRequest<LlmChatResult> {
        const body = this.buildRequestBody(req);
        if (!body.ok) {
            const failure: InFlightRequest<LlmChatResult> = LlmProtocolOutcomeMapper.failed(body.error);
            return failure;
        }
        const url = this.modelUrl(req, "generateContent");
        const headers = { "Content-Type": "application/json", ...req.extraHeaders };
        const request = this.http.postJson({ url, headers, body: JSON.stringify(body.value) });
        return LlmProtocolOutcomeMapper.fromClientResult(request, (raw) => {
            const record = raw as { candidates?: Array<{ content?: { parts?: unknown[] } }> };
            const parts = record.candidates?.[0]?.content?.parts ?? [];
            const blocks = GeminiMapper.partsToBlocks(parts);
            const extra = GeminiExtraMapper.fromResponse(raw);
            return { assistantText: MessageBodyText.fromBlocks(blocks), blocks, usage: UsageParser.parse("gemini", raw), ...(extra != null ? { extra } : {}) };
        });
    }

    private buildRequestBody(req: LlmChatRequest): Result<Record<string, unknown>, AppError> {
        let contents: unknown[];
        if (req.history != null && req.history.length > 0) {
            const mapped = GeminiMapper.chatMessagesToContents(req.history);
            if (!mapped.ok) {
                return Result.err(mapped.error);
            }
            contents = mapped.value;
        } else {
            const parts = GeminiMapper.blocksToParts(TextBlocks.of(req.userContent).blocks);
            if (!parts.ok) {
                return Result.err(parts.error);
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
        return Result.ok(body);
    }

    private modelUrl(req: LlmChatRequest, action: "generateContent" | "streamGenerateContent"): string {
        const path = `/models/${encodeURIComponent(req.vendorModelId)}:${action}`;
        const base = `${HttpUtil.joinUrl(req.baseUrl, path)}?key=${encodeURIComponent(req.apiKey)}`;
        return action === "streamGenerateContent" ? `${base}&alt=sse` : base;
    }
}
