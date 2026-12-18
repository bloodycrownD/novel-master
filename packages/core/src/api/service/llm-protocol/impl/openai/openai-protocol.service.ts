// 搬自 packages/core/src/internal/domain/repository/llm/openai.adapter.ts（驱动系统整改 w1-llm-openai：逐字搬；构造去 fetch 参数改 TransportRegistry 取值属性，流式改 postSse）。
/**
 * OpenAI-compatible protocol adapter (Chat Completions: tools, history, system, streaming).
 *
 * Wire serialization lives in {@link ./openai-content-mapper.js}; streaming posts
 * via the registered transport ({@link HttpTransport.postSse}) plus {@link ./openai-sse-parser.js}.
 *
 * When `OPENAI_TOOL_CHOICE_REQUIRED=1` and tools are sent, set `tool_choice` to `"required"`
 * instead of `"auto"` (E2E capture / providers that need forced tool calls).
 *
 * @module api/service/llm-protocol/impl/openai/openai-protocol.service
 */

import { assert } from "@/api/common/util/assert.js";
import { MessageBodyText } from "@/internal/domain/component/chat/message-body-text-formatter.js";
import { TextBlocks } from "@/api/model/chat/text-blocks.js";
import type { FetchFn } from "@/api/common/net/http-util.js";
import type { LlmChatResult, LlmListModelsResult } from "@/api/model/llm/index.js";
import type { LlmChatRequest, LlmProtocolService } from "../../port/llm-protocol.port.js";
import { OpenAiMapper } from "./openai-content-mapper.js";
import { RequestAbort } from "@/api/common/cancel/request-abort.js";
import { TextOnlyContent } from "../text-only-content.js";
import { UsageParser } from "../usage-parser.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import { TransportRegistry } from "@/api/driver/transport.js";
import { OpenAiSseParser } from "./openai-sse-parser.js";
import { ThinkingBody } from "../apply-thinking-to-body.js";

export class OpenAiProtocolService implements LlmProtocolService {
    readonly kind = "openai" as const;

    /** 网络传输没登记时用运行环境自带的全局 fetch（spec 驱动系统 A.1）。 */
    private get fetchFn(): FetchFn {
        return TransportRegistry.get()?.fetch ?? globalThis.fetch;
    }

    async listModels(req: Omit<LlmChatRequest, "vendorModelId" | "userContent" | "history">): Promise<LlmListModelsResult> {
        const url = HttpUtil.joinUrl(req.baseUrl, "/models");
        const fetched = await HttpUtil.fetchJson(this.fetchFn, url, { method: "GET", headers: { Authorization: `Bearer ${req.apiKey}`, ...req.extraHeaders }, signal: req.scope?.signal });
        // nm-throw: keep — 本项目 llm-protocol 协议层约定：adapter 契约 @throws（Promise<LlmChatResult> 无失败分支），transport/HttpUtil 的错误走 reject，由 model-request.service 的 catch 收口成 Result。
        if (!fetched.ok) throw fetched.error;
        const data = fetched.value as { data?: Array<{ id?: string }> };
        const models = (data.data ?? []).filter((m) => typeof m.id === "string").map((m) => ({ vendorModelId: m.id! }));
        return { models };
    }

    async chat(req: LlmChatRequest): Promise<LlmChatResult> {
        if (req.thinking == null && !req.stream && (req.tools == null || req.tools.length === 0) && (req.system == null || req.system === "") && (req.history == null || TextOnlyContent.isTextOnlyHistory(req.history))) {
            const url = HttpUtil.joinUrl(req.baseUrl, "/chat/completions");
            const userText = req.history != null && req.history.length > 0 ? TextOnlyContent.chatMessagesToTextOnly(req.history) : TextOnlyContent.blocksToTextOnly(TextBlocks.of(req.userContent).blocks);
            // nm-throw: keep — 本项目 mapper 解包约定：文本抽取域失败（Result.err）在本层解包进 adapter 的 reject 通道（chat 契约 @throws），由 model-request.service 的 catch 收口成 Result。
            if (!userText.ok) throw userText.error;

            const body: Record<string, unknown> = {
                model: req.vendorModelId,
                stream: false,
                messages: [{ role: "user", content: userText.value }],
                ...(req.sampling?.protocol === "openai" ? req.sampling.openai : {}),
            };
            ThinkingBody.apply("openai", body, req.thinking);
            // 与 buildBody 一致：自定义参数最后合并，覆盖同名标准字段。
            Object.assign(body, req.extraBody);

            const headers = { Authorization: `Bearer ${req.apiKey}`, "Content-Type": "application/json", ...req.extraHeaders };
            const fetched = await HttpUtil.fetchJson(this.fetchFn, url, { method: "POST", headers, body: JSON.stringify(body), signal: req.scope?.signal });
            // nm-throw: keep — 本项目 llm-protocol 协议层约定：adapter 契约 @throws（Promise<LlmChatResult> 无失败分支），transport/HttpUtil 的错误走 reject，由 model-request.service 的 catch 收口成 Result。
            if (!fetched.ok) throw fetched.error;
            const raw = fetched.value;
            const record = raw as { choices?: Array<{ message?: unknown }> };
            const blocks = OpenAiMapper.choiceToBlocks(record.choices?.[0]?.message ?? {});
            const assistantText = MessageBodyText.fromBlocks(blocks);
            const usage = UsageParser.parse("openai", raw);
            return { assistantText, blocks, raw, usage };
        }

        if (req.stream) {
            const url = HttpUtil.joinUrl(req.baseUrl, "/chat/completions");
            const parser = OpenAiSseParser.create({ onStream: req.onStream });

            try {
                const headers = { Authorization: `Bearer ${req.apiKey}`, "Content-Type": "application/json", ...req.extraHeaders };
                const init = { method: "POST", headers, body: JSON.stringify(this.buildBody(req, true)), signal: req.scope?.signal };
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
            // 保持既有顺序：正常收尾也先构造一次 partial——它先 emit 流中已完整的
            // tool-use 并标记 emittedToolIndices，finish 只补剩余项，事件次序不变。
            const partialResult = parser.finishPartial();
            const finishResult = aborted ? partialResult : parser.finish();
            const { blocks, streamRaw, degradedToolCalls } = finishResult;
            const assistantText = MessageBodyText.fromBlocks(blocks);
            const usage = UsageParser.parse("openai", streamRaw);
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

        const url = HttpUtil.joinUrl(req.baseUrl, "/chat/completions");
        const headers = { Authorization: `Bearer ${req.apiKey}`, "Content-Type": "application/json", ...req.extraHeaders };
        const fetched = await HttpUtil.fetchJson(this.fetchFn, url, { method: "POST", headers, body: JSON.stringify(this.buildBody(req, false)), signal: req.scope?.signal });
        // nm-throw: keep — 本项目 llm-protocol 协议层约定：adapter 契约 @throws（Promise<LlmChatResult> 无失败分支），transport/HttpUtil 的错误走 reject，由 model-request.service 的 catch 收口成 Result。
        if (!fetched.ok) throw fetched.error;
        const raw = fetched.value;
        const record = raw as { choices?: Array<{ message?: unknown }> };
        const blocks = OpenAiMapper.choiceToBlocks(record.choices?.[0]?.message ?? {});
        const assistantText = MessageBodyText.fromBlocks(blocks);
        const usage = UsageParser.parse("openai", raw);
        return { assistantText, blocks, raw, usage };
    }

    private withSystemMessage(req: LlmChatRequest, messages: unknown[]): unknown[] {
        if (req.system != null && req.system !== "") {
            return [{ role: "system", content: req.system }, ...messages];
        }
        return messages;
    }

    private buildBody(req: LlmChatRequest, stream: boolean): Record<string, unknown> {
        let messages: unknown[];
        if (req.history != null && req.history.length > 0) {
            const mapped = OpenAiMapper.chatMessagesTo(req.history);
            // nm-throw: keep — 本项目 mapper 解包约定：映射域失败在本层解包进 adapter 的 reject 通道（chat 契约 @throws），由 model-request.service 的 catch 收口成 Result。
            if (!mapped.ok) throw mapped.error;
            messages = this.withSystemMessage(req, mapped.value);
        } else {
            const content = TextOnlyContent.blocksToTextOnly(TextBlocks.of(req.userContent).blocks);
            // nm-throw: keep — 本项目 mapper 解包约定：文本抽取域失败在本层解包进 adapter 的 reject 通道（chat 契约 @throws），由 model-request.service 的 catch 收口成 Result。
            if (!content.ok) throw content.error;
            messages = this.withSystemMessage(req, [{ role: "user", content: content.value }]);
        }
        const body: Record<string, unknown> = {
            model: req.vendorModelId,
            messages,
            stream,
        };
        // OpenAI only emits `usage` on the final stream chunk when include_usage is set.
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
        ThinkingBody.apply("openai", body, req.thinking);
        // 自定义参数最后合并：用户显式配置覆盖一切同名 wire 字段（含 sampling / thinking）。
        Object.assign(body, req.extraBody);
        return body;
    }
}
