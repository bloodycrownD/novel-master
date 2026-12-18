/**
 * Google Gemini protocol adapter (structured contents, tools, streaming via postSse).
 *
 * 驱动系统整改（2026-12-13，spec A.1/A.2/A.6）：自 internal/domain/repository/llm/gemini.adapter.ts 逐字搬入，改名 gemini-protocol.service.ts。
 *
 * @module domain/repo/llm/gemini.adapter
 */

import { MessageBodyText } from "@/internal/domain/component/chat/message-body-text-formatter.js";
import { TextBlocks } from "@/api/model/chat/text-blocks.js";
import type { FetchFn } from "@/api/common/net/http-util.js";
import type { LlmChatResult, LlmListModelsResult } from "@/api/model/llm/index.js";
import type { LlmChatRequest, LlmProtocolService } from "../../port/llm-protocol.port.js";
import { GeminiMapper } from "./gemini-content-mapper.js";
import { GeminiSseParser } from "./gemini-sse-parser.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import { assert } from "@/api/common/util/assert.js";
import { TransportRegistry } from "@/api/driver/transport.js";
import { RequestAbort } from "@/api/common/cancel/request-abort.js";
import { ThinkingBody } from "@/api/service/llm-protocol/impl/apply-thinking-to-body.js";
import { UsageParser } from "@/api/service/llm-protocol/impl/usage-parser.js";

export class GeminiProtocolService implements LlmProtocolService {
    readonly kind = "gemini" as const;

    private get fetchFn(): FetchFn {
        return TransportRegistry.get()?.fetch ?? globalThis.fetch;
    }

    async listModels(req: Omit<LlmChatRequest, "vendorModelId" | "userContent" | "history">): Promise<LlmListModelsResult> {
        const url = `${HttpUtil.joinUrl(req.baseUrl, "/models")}?key=${encodeURIComponent(req.apiKey)}`;
        const fetched = await HttpUtil.fetchJson(this.fetchFn, url, { method: "GET", headers: { ...req.extraHeaders }, signal: req.scope?.signal });
        // nm-throw: keep — llm-protocol 协议层边界转码：adapter 契约 @throws，transport catch → reject（error-matrix-final W4 定性）。
        if (!fetched.ok) throw fetched.error;
        const data = fetched.value as { models?: Array<{ name?: string; displayName?: string }> };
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
    }

    async chat(req: LlmChatRequest): Promise<LlmChatResult> {
        if (req.stream) {
            const url = this.modelUrl(req, "streamGenerateContent");
            const parser = GeminiSseParser.create({ onStream: req.onStream });

            try {
                const headers = { "Content-Type": "application/json", ...req.extraHeaders };
                const init = { method: "POST", headers, body: JSON.stringify(this.buildRequestBody(req)), signal: req.scope?.signal };
                const transport = TransportRegistry.get();
                assert(transport != null, "网络传输驱动没有登记");
                await transport.postSse({ url, init, onChunk: (chunk) => parser.feed(chunk), signal: req.scope?.signal });
            } catch (error) {
                if (!RequestAbort.isAborted(error, req.scope?.signal)) {
                    // nm-throw: keep — adapter 层契约：chat 以 reject 报错（Promise<LlmChatResult> 无失败分支），由 model-request.service 的 catch 收口成 Result。
                    throw error;
                }
            }

            const aborted = req.scope?.signal.aborted === true;
            const finishResult = aborted ? parser.finishPartial() : parser.finish();
            const { blocks, streamRaw, degradedToolCalls = [] } = finishResult;
            const assistantText = MessageBodyText.fromBlocks(blocks);
            const usage = UsageParser.parse("gemini", streamRaw);
            const result: LlmChatResult = {
                assistantText,
                blocks,
                raw: streamRaw ?? { streamed: true },
                usage,
                ...(degradedToolCalls.length > 0 ? { degradedToolCalls } : {}),
            };
            req.onStream?.({ type: "done", result });
            return result;
        }

        const url = this.modelUrl(req, "generateContent");
        const headers = { "Content-Type": "application/json", ...req.extraHeaders };
        const fetched = await HttpUtil.fetchJson(this.fetchFn, url, { method: "POST", headers, body: JSON.stringify(this.buildRequestBody(req)), signal: req.scope?.signal });
        // nm-throw: keep — 本项目 llm-protocol 协议层约定：adapter 契约 @throws（Promise<LlmChatResult> 无失败分支），transport/HttpUtil 的错误走 reject，由 model-request.service 的 catch 收口成 Result。
        if (!fetched.ok) throw fetched.error;
        const raw = fetched.value;
        const record = raw as { candidates?: Array<{ content?: { parts?: unknown[] } }> };
        const parts = record.candidates?.[0]?.content?.parts ?? [];
        const blocks = GeminiMapper.partsToBlocks(parts);
        const assistantText = MessageBodyText.fromBlocks(blocks);
        const usage = UsageParser.parse("gemini", raw);
        return { assistantText, blocks, raw, usage };
    }

    private buildRequestBody(req: LlmChatRequest): Record<string, unknown> {
        let contents: unknown[];
        if (req.history != null && req.history.length > 0) {
            const mapped = GeminiMapper.chatMessagesToContents(req.history, { toolLookupMessages: req.toolUseLookupMessages, knownToolNames: req.tools?.map((t) => t.name) });
            // nm-throw: keep — 本项目 mapper 解包约定：映射域失败（Result.err）在本层解包进 adapter 的 reject 通道（chat 契约 @throws），由 model-request.service 的 catch 收口成 Result。
            if (!mapped.ok) throw mapped.error;
            contents = mapped.value;
        } else {
            const parts = GeminiMapper.blocksToParts(TextBlocks.of(req.userContent).blocks);
            // nm-throw: keep — 本项目 mapper 解包约定：映射域失败在本层解包进 adapter 的 reject 通道（chat 契约 @throws），由 model-request.service 的 catch 收口成 Result。
            if (!parts.ok) throw parts.error;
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
        ThinkingBody.apply("gemini", body, req.thinking);
        // 自定义参数最后合并：用户显式配置覆盖一切同名 wire 字段（含 generationConfig）。
        Object.assign(body, req.extraBody);
        return body;
    }

    private modelUrl(req: LlmChatRequest, action: "generateContent" | "streamGenerateContent"): string {
        const path = `/models/${encodeURIComponent(req.vendorModelId)}:${action}`;
        const base = `${HttpUtil.joinUrl(req.baseUrl, path)}?key=${encodeURIComponent(req.apiKey)}`;
        return action === "streamGenerateContent" ? `${base}&alt=sse` : base;
    }
}
