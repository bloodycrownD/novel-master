/**
 * 服务商模型列表拉取管理器：向服务商拉取模型名单并直接返回，不落库。
 *
 * @module domain/manager/provider/provider-model-fetch.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Cancelled, Completed, Failed, Replaced, type Outcome } from "@/api/common/errors/outcome.js";
import type { FetchedModel } from "@/api/model/provider/fetched-model.js";
import { RequestAbort } from "@/api/common/cancel/request-abort.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { AbortScopeFactory } from "@/internal/domain/component/abort/abort-scope-factory.js";
import { ApplicationModelIdCodec } from "@/internal/domain/component/provider/application-model-id.codec.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/** 一次拉取的最长等待。 */
const FETCH_TIMEOUT_MS = 60_000;

export class ProviderModelFetchManager extends BaseManager {
    protected readonly row = "providerModelFetchManager";

    private get providerManager() { return this.container.get("providerManager"); }
    private get llmProtocolService() { return this.container.get("llmProtocolService"); }

    /** 每个服务商的在途拉取；结束后移除。 */
    private readonly inFlight = new Map<string, InFlightRequest<FetchedModel[]>>();

    /**
     * 同一服务商已有在途拉取时返回同一个请求，不重复发网络请求。
     * 取消信号在这里创建，终止权经在途请求交出去。
     */
    fetchByProviderId(providerId: string): InFlightRequest<FetchedModel[]> {
        const existing = this.inFlight.get(providerId);
        if (existing == null) {
            const scope = AbortScopeFactory.create({ timeoutMs: FETCH_TIMEOUT_MS });
            const request: InFlightRequest<FetchedModel[]> = {
                result: (async (): Promise<Outcome<FetchedModel[]>> => {
                    const got = await this.providerManager.queryById(providerId);
                    if (!got.ok) {
                        return new Failed(got.error);
                    }
                    const provider = got.value;
                    const apiKey = await this.providerManager.resolveApiKey(provider);
                    if (!apiKey.ok) {
                        return new Failed(apiKey.error);
                    }
                    const adapter = this.llmProtocolService.forKind(provider.protocol);
                    let models: readonly { vendorModelId: string; displayName?: string | null }[];
                    try {
                        const result = await adapter.listModels({ baseUrl: provider.baseUrl, apiKey: apiKey.value, extraHeaders: provider.headers, scope });
                        models = result.models;
                    } catch (cause) {
                        if (!RequestAbort.isAborted(cause)) {
                            const detail = cause instanceof Error ? cause.message : String(cause);
                            return new Failed(cause instanceof AppError ? cause : new AppError("INFRA_UNEXPECTED_ERROR", { detail }, { cause }));
                        }
                        return new Cancelled(scope.reason ?? "user-stop");
                    }
                    const interrupt = scope.checkpoint();
                    if (interrupt == null) {
                        return new Completed(models.map((model) => ({
                            vendorModelId: ApplicationModelIdCodec.normalizeVendorModelId(providerId, model.vendorModelId),
                            displayName: model.displayName ?? null,
                        })));
                    }
                    return interrupt.kind === "replaced" ? new Replaced() : new Cancelled(interrupt.reason);
                })().finally(() => {
                    this.inFlight.delete(providerId);
                    scope.dispose();
                }),
                abort: () => scope.abort(),
            };
            this.inFlight.set(providerId, request);
            return request;
        }
        return existing;
    }
}
