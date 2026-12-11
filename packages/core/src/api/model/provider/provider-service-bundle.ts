/**
 * Provider 域装配包类型：三个服务共享同一组管理器，由登记表 `providerBundle`
 * 行一并装配再拆成取值行（spec §行表 providerBundle）。
 * 定义逐字搬自 ProviderServiceFactory.create 的返回包类型
 * （api/factory/provider/provider-service-factory.ts，工厂目录退役后归此）。
 *
 * @module api/model/provider/provider-service-bundle
 */

import type { ProviderService } from "@/api/service/provider/port/provider.port.js";
import type { ProviderModelService } from "@/api/service/provider/port/provider-model.port.js";
import type { ModelRequestService } from "@/api/service/provider/port/model-request.port.js";

export interface ProviderServiceBundle {
    readonly providers: ProviderService;
    readonly providerModels: ProviderModelService;
    readonly modelRequests: ModelRequestService;
}
