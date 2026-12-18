/**
 * search 服务出口（`@novel-master/core/service/search`）：搜索引擎编辑零件与
 * 配置服务（layer-exports-plan §3.1 根出口表 H1 §4-08；service-rules §4.1 起
 * 配置读写经 SearchConfigService，SearchConfigStore 不再出厂）。
 * SearchEngineValidator / CurlImportParser 本体经 DefaultSearchPartsService 逐字转调，不再从出口转出。
 * 数据契约走 `@novel-master/core/model/search`；实例是登记表行，走 `@novel-master/core/registry`。
 *
 * @module api/service/search
 */

export type { SearchPartsService, CurlCommandDraft, CurlParseError } from "./port/search-parts.port.js";
export type { SearchConfigService } from "./port/search-config.port.js";
export { DefaultSearchPartsService } from "./impl/search-parts.service.js";
