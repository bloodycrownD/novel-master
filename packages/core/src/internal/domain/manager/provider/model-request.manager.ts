/**
 * LLM chat request for saved models。
 *
 * @module domain/manager/provider/model-request.manager
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { AppErrorOps } from "@/api/common/errors/app-error.js";
import { Cancelled, Completed, Failed, Replaced, type Outcome } from "@/api/common/errors/outcome.js";
import { ErrorGuards } from "@/api/common/errors/error-guards.js";
import { RequestAbort } from "@/api/common/cancel/request-abort.js";
import { AbortScopeFactory } from "@/internal/domain/component/abort/abort-scope-factory.js";
import type { AbortScope } from "@/api/common/cancel/abort-scope.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { LlmChatResult, LlmStreamEvent, LlmToolDefinition } from "@/api/model/llm/index.js";
import { ThinkingLevelPresets } from "@/internal/domain/model/provider/thinking-level-presets.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { ModelSamplingParams } from "@/api/model/provider/model-sampling-params.js";
import type { ModelThinkingParams } from "@/internal/domain/model/provider/model-thinking-params.js";
import type { LlmChatRequest } from "@/internal/domain/repository/llm-protocol/port/llm-protocol.port.js";

export interface ModelRequestOptions {
    readonly history?: readonly ChatMessageData[];
    /** Full session messages (including hidden) for Gemini tool_use id → name resolution. */
    readonly toolUseLookupMessages?: readonly ChatMessageData[];
    readonly system?: string;
    readonly tools?: readonly LlmToolDefinition[];
    readonly stream?: boolean;
    readonly onStream?: (event: LlmStreamEvent) => void;
    readonly sampling?: ModelSamplingParams;
    /** 覆盖已保存模型的思考参数。 */
    readonly thinking?: ModelThinkingParams;
}

/** 重试：最多再来几次、起步隔多久、最长隔多久、间隔上下浮动多少。 */
const MAX_RETRIES = 2;
const BASE_DELAY_MS = 200;
const MAX_DELAY_MS = 2_000;
const JITTER_RATIO = 0.2;

/**
 * 「本 attempt 已产出可见内容」的可判据事件族。
 *
 * 与 `agent-runner.ts` 记 `firstContentAtMs` 用的 `CHAT:TEXT_DELTA || CHAT:THINKING_DELTA`
 * 同族，另加 `CHAT:TOOL_USE`（工具调用同样已对用户可见）。
 * `usage` / `CHAT:END` 不置闩：它们不承载可见输出。
 */
const PRODUCED_EVENT_TYPES = new Set<LlmStreamEvent["type"]>(["CHAT:TEXT_DELTA", "CHAT:THINKING_DELTA", "CHAT:TOOL_USE"]);

/**
 * 重试策略矩阵：abort 形态 / 流超时相位 / 领域错误 / HTTP 状态四段判定。
 * 分支顺序本身就是不变量：超时相位先于「非 PROVIDER_* 默认 true」，abort 文本判定又先于
 * 「无状态码默认可重试」。
 */
function isRetryableError(error: unknown): boolean {
    if (RequestAbort.isAbortLikeError(error)) {
        return false;
    }
    if (AppErrorOps.is(error, "PROVIDER_STREAM_TIMEOUT")) {
        return error.details?.phase === "first-chunk";
    }
    if (!ErrorGuards.inDomain(error, "PROVIDER")) {
        return true;
    }
    if (error.message.toLowerCase().includes("abort")) {
        return false;
    }
    if (error.key !== "PROVIDER_HTTP_ERROR") {
        return false;
    }
    const matched = /HTTP\s+(\d{3})/.exec(error.message);
    if (matched == null) {
        return true;
    }
    const status = Number(matched[1]);
    return status === 429 || status >= 500;
}

/** 可取消退避：被取消返回 false，正常等完返回 true。timer 与取消监听必须成对清理。 */
async function delayWithSignal(ms: number, scope: AbortScope): Promise<boolean> {
    if (ms > 0) {
        return await new Promise<boolean>((resolve) => {
            let detach: (() => void) | undefined;
            const timer = setTimeout(() => {
                detach?.();
                resolve(true);
            }, ms);
            detach = scope.onCancel(() => {
                clearTimeout(timer);
                resolve(false);
            });
        });
    }
    return scope.checkpoint() == null;
}

/**
 * Sends chat requests via protocol repositories（登记表 `modelRequestService` 行体）。
 */
export class DefaultModelRequestService {
    private get modelManager() { return CoreContainer.get("modelManager"); }
    private get providerRepository() { return CoreContainer.get("providerRepository"); }
    private get providerManager() { return CoreContainer.get("providerManager"); }
    private get llmProtocolManager() { return CoreContainer.get("llmProtocolManager"); }

    /**
     * 结果从返回值上等，终止也从返回值上发；调用方不接触取消信号。
     * 终止会掐断正在进行的这一次尝试，并且不再重试。
     */
    request(savedModelId: string, userContent: string, options?: ModelRequestOptions): InFlightRequest<LlmChatResult> {
        const scope = AbortScopeFactory.create();
        let abortCurrent: () => void = () => {};
        const handed: InFlightRequest<LlmChatResult> = {
            abort: () => {
                scope.abort("user-stop");
                abortCurrent();
            },
            result: this.send(savedModelId, userContent, options, scope, (abort) => { abortCurrent = abort; }),
        };
        return handed;
    }

    private async send(savedModelId: string, userContent: string, options: ModelRequestOptions | undefined, scope: AbortScope, onAttempt: (abort: () => void) => void): Promise<Outcome<LlmChatResult>> {
        const asserted = await this.modelManager.queryById(savedModelId);
        if (!asserted.ok || asserted.value == null) {
            return new Failed(new AppError("PROVIDER_MODEL_NOT_SAVED", { detail: `Model not saved: ${savedModelId}. Fetch and save the model first.`, modelId: savedModelId }));
        }
        const saved = asserted.value;
        if (!saved.enabled) {
            return new Failed(new AppError("PROVIDER_MODEL_UNAVAILABLE", { modelId: savedModelId, model_label: saved.modelName }));
        }
        const { providerId, vendorModelId } = saved;
        const provider = await this.providerRepository.queryById(providerId);
        if (!provider.ok || provider.value == null) {
            return new Failed(new AppError("PROVIDER_NOT_FOUND", { detail: `Provider not found: ${providerId}`, providerId }));
        }
        const row = provider.value;
        const apiKeyResult = await this.providerManager.queryApiKeyByProvider(row);
        if (!apiKeyResult.ok) {
            return new Failed(new AppError("PROVIDER_API_KEY_NOT_SET", { detail: apiKeyResult.error.message, providerId: row.id }));
        }
        const apiKey = apiKeyResult.value;
        let sampling = options?.sampling;
        if (sampling === undefined) {
            const savedSampling = saved.settings.generation.sampling;
            if (savedSampling.enabled && savedSampling.params != null) {
                sampling = savedSampling.params;
            }
        }

        let thinking = options?.thinking;
        if (thinking === undefined) {
            const thinkingLevel = saved.settings.generation.thinkingLevel;
            if (thinkingLevel !== "off") {
                thinking = ThinkingLevelPresets.toModelThinkingParams(thinkingLevel, row.protocol, vendorModelId, saved.settings.generation.sampling);
            }
        }

        try {
            let attempt = 0;
            let attemptEmitted = false;
            while (true) {
                // 准备期间就被终止的，不再发网络请求。
                if (scope.checkpoint() != null) {
                    const cancelled: Outcome<LlmChatResult> = new Cancelled(scope.reason ?? "user-stop");
                    return cancelled;
                }
                attempt += 1;
                attemptEmitted = false;
                let onStream: ((event: LlmStreamEvent) => void) | undefined;
                if (options?.onStream != null) {
                    onStream = (ev) => {
                        if (PRODUCED_EVENT_TYPES.has(ev.type)) {
                            attemptEmitted = true;
                        }
                        options.onStream!(ev);
                    };
                }
                const chatArgs: LlmChatRequest = {
                    baseUrl: row.baseUrl,
                    apiKey,
                    vendorModelId,
                    userContent,
                    extraHeaders: row.headers,
                    extraBody: row.bodyParams,
                    history: options?.history,
                    toolUseLookupMessages: options?.toolUseLookupMessages,
                    system: options?.system,
                    tools: options?.tools,
                    stream: options?.stream,
                    onStream,
                    sampling,
                    thinking,
                };
                const inFlight = this.llmProtocolManager.chat(row.protocol, chatArgs);
                const detach = scope.onCancel(() => inFlight.abort());
                onAttempt(() => inFlight.abort());
                let outcome: Outcome<LlmChatResult>;
                try {
                    outcome = await inFlight.result;
                } finally {
                    detach();
                }
                switch (outcome.kind) {
                    case "completed":
                        return new Completed(outcome.value);
                    case "cancelled":
                        return new Cancelled(scope.reason ?? outcome.reason);
                    case "replaced":
                        return new Replaced();
                    case "failed": {
                        const canRetry = attempt <= MAX_RETRIES && !attemptEmitted && isRetryableError(outcome.error);
                        if (!canRetry) {
                            return outcome;
                        }
                        const baseDelayMs = Math.min(BASE_DELAY_MS * 2 ** Math.max(0, attempt - 1), MAX_DELAY_MS);
                        const waited = await delayWithSignal(Math.max(0, Math.round(baseDelayMs + (Math.random() * 2 - 1) * baseDelayMs * JITTER_RATIO)), scope);
                        if (!waited) {
                            return new Cancelled(scope.reason ?? "user-stop");
                        }
                        continue;
                    }
                }
            }
        } finally {
            scope.dispose();
        }
    }
}
