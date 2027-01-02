/**
 * 服务商模型列表拉取管理器：向服务商拉取模型名单并直接返回，不落库。
 *
 * @module domain/manager/model/model-fetch.manager
 */

import { Completed, Failed, type Outcome } from "@/api/common/errors/outcome.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { FetchedModel } from "@/api/model/provider/fetched-model.js";
import { ModelIdCodec } from "@/internal/domain/component/model/model-id.codec.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

export class ModelFetchManager extends BaseManager {
    protected readonly row = "modelFetchManager";

    private get providerManager() { return this.container.get("providerManager"); }
    private get llmProtocolManager() { return this.container.get("llmProtocolManager"); }

    /** 每个服务商的在途拉取 Promise；请求结果落定后移除。 */
    // 进程内去重状态，不是事务状态：本行在事务范围名单里，事务中新建的实例必须看到同一份，所以挂在类上。
    private static readonly inFlight = new Map<string, Promise<InFlightRequest<FetchedModel[]>>>();

    /**
     * 同一个服务商正在拉取时又发起一次，返回的是同一个在途请求，不重复发网络请求；
     * 上一次拉取结束后不再保留任何东西。
     * 拿到返回值时已经拿到真正的在途请求，终止权直接交给调用方。
     */
    fetchByProviderId(providerId: string): Promise<InFlightRequest<FetchedModel[]>> {
        const existing = ModelFetchManager.inFlight.get(providerId);
        if (existing == null) {
            const requestPromise = this.providerManager.queryById(providerId).then(async (got): Promise<InFlightRequest<FetchedModel[]>> => {
                if (got.ok) {
                    const provider = got.value;
                    const apiKey = await this.providerManager.queryApiKeyByProvider(provider);
                    if (apiKey.ok) {
                        const listRequest = this.llmProtocolManager.listModels(provider.protocol, {
                            baseUrl: provider.baseUrl,
                            apiKey: apiKey.value,
                            extraHeaders: provider.headers,
                        });
                        return {
                            abort: () => listRequest.abort(),
                            result: listRequest.result.then((outcome): Outcome<FetchedModel[]> => {
                                if (outcome.kind === "completed") {
                                    return new Completed(outcome.value.models.map((model) => ({
                                        vendorModelId: ModelIdCodec.normalize(providerId, model.vendorModelId),
                                        displayName: model.displayName ?? null,
                                    })));
                                }
                                return outcome;
                            }),
                        };
                    }
                    return { result: Promise.resolve(new Failed(apiKey.error)), abort: () => {} };
                }
                return { result: Promise.resolve(new Failed(got.error)), abort: () => {} };
            });
            ModelFetchManager.inFlight.set(providerId, requestPromise);
            void requestPromise.then((request) => request.result).finally(() => {
                ModelFetchManager.inFlight.delete(providerId);
            });
            return requestPromise;
        }
        return existing;
    }
}
