/**
 * 服务商模型列表拉取管理器：适配器调用与取消登记，拉到的名单直接返回。
 *
 * @module domain/manager/provider/provider-model-fetch.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import type { FetchedModel } from "@/api/model/provider/fetched-model.js";
import { Cancelled, Completed, Failed, type Outcome } from "@/api/common/errors/outcome.js";
import { RequestAbort } from "@/api/common/cancel/request-abort.js";
import { ABORT_KEY } from "@/api/model/abort/abort-key.js";
import type { AbortScope } from "@/api/common/cancel/abort-scope.js";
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
    private get abortRegistry() { return this.container.get("abortRegistry"); }

    async fetchByProviderId(providerId: string, scope?: AbortScope, cancel?: ProviderModelFetchCancelParams): Promise<Outcome<FetchedModel[]>> {
        let managed: AbortScope | null = null;
        if (scope == null && cancel != null) {
            managed = AbortScopeFactory.create(cancel.timeoutMs !== undefined ? { timeoutMs: cancel.timeoutMs } : {});
            const key = ABORT_KEY.providerModels(providerId);
            if (cancel.exclusive === true) {
                if (!this.abortRegistry.tryRegister(key, managed)) {
                    managed.dispose();
                    return new Failed(cancel.conflictError ?? new AppError("PROVIDER_MODELS_IN_FLIGHT", { detail: key }));
                }
            } else {
                this.abortRegistry.register(key, managed);
            }
        }
        const effective = scope ?? managed ?? AbortScopeFactory.create();
        try {
            const before = managed?.checkpoint() ?? null;
            if (before == null) {
                const got = await this.providerManager.queryById(providerId);
                if (!got.ok) {
                    return new Failed(got.error);
                }
                const provider = got.value;
                const apiKeyResult = await this.providerApiKey.resolve(provider);
                if (!apiKeyResult.ok) {
                    return new Failed(apiKeyResult.error);
                }
                const adapter = this.llmProtocolService.forKind(provider.protocol);
                let models: readonly { vendorModelId: string; displayName?: string | null }[];
                try {
                    const result = await adapter.listModels({ baseUrl: provider.baseUrl, apiKey: apiKeyResult.value, extraHeaders: provider.headers, scope: effective });
                    models = result.models;
                } catch (cause) {
                    if (!RequestAbort.isAborted(cause)) {
                        const detail = cause instanceof Error ? cause.message : String(cause);
                        return new Failed(cause instanceof AppError ? cause : new AppError("INFRA_UNEXPECTED_ERROR", { detail }, { cause }));
                    }
                    return new Cancelled("user-stop");
                }
                const after = managed?.checkpoint() ?? null;
                if (after == null) {
                    return new Completed(models.map((model) => ({
                        vendorModelId: ApplicationModelIdCodec.normalizeVendorModelId(providerId, model.vendorModelId),
                        displayName: model.displayName ?? null,
                    })));
                }
                return after;
            }
            return before;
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
