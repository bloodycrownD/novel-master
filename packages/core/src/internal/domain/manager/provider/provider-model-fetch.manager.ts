/**
 * 服务商模型列表拉取管理器：适配器调用、模型建议落库与取消登记。
 *
 * @module domain/manager/provider/provider-model-fetch.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { ABORT_KEY } from "@/api/model/abort/abort-key.js";
import type { AbortScope } from "@/api/common/cancel/abort-scope.js";
import { AbortError } from "@/internal/infra/abort/create-abort-error.js";
import { AbortScopeFactory } from "@/internal/domain/component/abort/abort-scope-factory.js";
import { ApplicationModelIdCodec } from "@/internal/domain/component/provider/application-model-id.codec.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/** fetch 的取消参数。 */
interface ProviderModelFetchCancelParams {
    /** 任务级 deadline；缺省不设（只提供手动取消）。 */
    readonly timeoutMs?: number;
    /** true 走 `tryRegister` 独占 claim（模型拉取并发冲突），缺省 `register` 覆盖语义。 */
    readonly exclusive?: boolean;
    /** exclusive claim 失败时返回的业务错误；缺省 `PROVIDER_MODELS_IN_FLIGHT`（detail=登记键）。 */
    readonly conflictError?: AppError;
}

export class ProviderModelFetchManager extends BaseManager {
    protected readonly row = "providerModelFetchManager";

    private get providerManager() { return this.container.get("providerManager"); }
    private get providerApiKey() { return this.container.get("providerApiKey"); }
    private get llmProtocolService() { return this.container.get("llmProtocolService"); }
    private get modelSuggestionManager() { return this.container.get("modelSuggestionManager"); }
    private get abortRegistry() { return this.container.get("abortRegistry"); }

    async fetchByProviderId(providerId: string, scope?: AbortScope, cancel?: ProviderModelFetchCancelParams): Promise<Result<void, AppError>> {
        let managed: AbortScope | null = null;
        if (scope == null && cancel != null) {
            managed = AbortScopeFactory.create(cancel.timeoutMs !== undefined ? { timeoutMs: cancel.timeoutMs } : {});
            const key = ABORT_KEY.providerModels(providerId);
            if (cancel.exclusive === true) {
                if (!this.abortRegistry.tryRegister(key, managed)) {
                    managed.dispose();
                    return Result.err(cancel.conflictError ?? new AppError("PROVIDER_MODELS_IN_FLIGHT", { detail: key }));
                }
            } else {
                this.abortRegistry.register(key, managed);
            }
        }
        const effective = scope ?? managed ?? AbortScopeFactory.create();
        try {
            if (managed?.checkpoint() == null) {
                const got = await this.providerManager.queryById(providerId);
                if (!got.ok) {
                    return Result.err(got.error);
                }
                const provider = got.value;
                const apiKeyResult = await this.providerApiKey.resolve(provider);
                if (apiKeyResult.ok) {
                    const adapter = this.llmProtocolService.forKind(provider.protocol);
                    const result = await adapter.listModels({ baseUrl: provider.baseUrl, apiKey: apiKeyResult.value, extraHeaders: provider.headers, scope: effective });
                    const seen = new Set<string>();
                    for (const model of result.models) {
                        const vendorModelId = ApplicationModelIdCodec.normalizeVendorModelId(providerId, model.vendorModelId);
                        seen.add(vendorModelId);
                        await this.modelSuggestionManager.upsert({
                            providerId,
                            vendorModelId,
                            displayName: model.displayName ?? null,
                            stale: false,
                            lastSeenAtMs: Date.now(),
                        });
                    }
                    await this.modelSuggestionManager.updateStaleByProviderId(providerId, seen);
                    if (managed?.checkpoint() == null) {
                        return Result.ok(undefined);
                    }
                    // nm-throw: keep — 取消沿 reject 通道上行、不进 Result。
                    throw AbortError.create();
                }
                return Result.err(new AppError("PROVIDER_API_KEY_NOT_SET", { detail: apiKeyResult.error.message, providerId }));
            }
            // 请求前检查点：已取消直接中止。
            // nm-throw: keep — 取消沿 reject 通道上行、不进 Result。
            throw AbortError.create();
        } finally {
            if (managed != null) {
                this.abortRegistry.unregister(ABORT_KEY.providerModels(providerId), managed);
                managed.dispose();
            }
        }
    }

    /** 取消在途模型拉取；无在途登记时静默 no-op。 */
    cancelByProviderId(providerId: string): void {
        this.abortRegistry.abort(ABORT_KEY.providerModels(providerId));
    }
}
