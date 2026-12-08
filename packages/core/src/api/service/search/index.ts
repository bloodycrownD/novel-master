/**
 * search 服务出口（`@novel-master/core/service/search`）：模板校验与 curl
 * 导入的零件服务（layer-exports-plan §3.1 根出口表 H1 §4-08 归位后）。
 * SearchEngine / CurlImport 本体经 SearchParts 单例逐字转调，不再从出口转出。
 * 数据契约走 `@novel-master/core/model/search`；store 装配走
 * `@novel-master/core/factory`。
 *
 * @module api/service/search
 */

export type {
    SearchPartsService,
    CurlCommandDraft,
    CurlParseError,
} from "./port/search-parts.port.js";
export { SearchParts } from "./impl/search-parts.service.js";
