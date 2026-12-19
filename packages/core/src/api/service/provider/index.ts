/**
 * provider 域服务出口（`@novel-master/core/service/provider`）：服务商配置的端口面。
 * 模型相关的服务在 `@novel-master/core/service/model`。数据契约走
 * `@novel-master/core/model/provider`；实例走 `@novel-master/core/registry`。
 *
 * @module api/service/provider
 */

export type {
    ProviderService,
    ProviderListItem,
    EditProviderPatch,
    CreateProviderInput,
} from "./port/provider.port.js";
