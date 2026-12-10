/**
 * search 装配出口（`@novel-master/core/factory` 经 search 段）：SearchConfig
 * 服务工厂（kkv + secretStore 装配，返回 `SearchConfigService` 服务接口——
 * service-rules §5.4 / §4.1，store 不再出厂；两端 runtime 装配点各调一次）。
 * 数据契约走 `@novel-master/core/model/search`；校验 / 导入走
 * `@novel-master/core/service/search`。
 *
 * @module api/factory/search/search-config-factory
 */

import { DefaultSearchConfigService } from "@/api/service/search/impl/search-config.service.js";
import type { SearchConfigDeps } from "@/internal/domain/manager/tool/search/search-config.manager.js";
import type { SearchConfigService } from "@/api/service/search/port/search-config.port.js";

/**
 * SearchConfig 服务装配工厂：返回 `SearchConfigService` 服务接口（服务类内持
 * `SearchConfig.createStore` 产物，方法面与 store 同名同签名）。
 */
export const SearchConfigFactory = {
    createStore(deps: SearchConfigDeps): SearchConfigService {
        return new DefaultSearchConfigService(deps);
    },
} as const;
