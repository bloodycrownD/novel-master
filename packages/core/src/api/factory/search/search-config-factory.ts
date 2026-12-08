/**
 * search 装配出口（`@novel-master/core/factory` 经 search 段）：SearchConfig
 * store 工厂（kkv + secretStore 装配到 AgentTurnRuntimePort.searchConfig，
 * layer-exports-plan §3.1 根出口表 H3 §4-08 段）。数据契约走
 * `@novel-master/core/model/search`；校验 / 导入走 `@novel-master/core/service/search`。
 *
 * @module api/factory/search/search-config-factory
 */

import { SearchConfig } from "@/internal/domain/manager/tool/search/search-config.manager.js";
import type { SearchConfigDeps } from "@/internal/domain/manager/tool/search/search-config.manager.js";

import type { SearchConfigStore } from "@/api/model/search/search-config-store.js";

/**
 * SearchConfig store 装配工厂：工厂体逐字转调 `SearchConfig.createStore`，
 * 返回同一 store 形态（两端 runtime 装配点各调一次）。
 */
export const SearchConfigFactory = {
    createStore(deps: SearchConfigDeps): SearchConfigStore {
        return SearchConfig.createStore(deps);
    },
} as const;
