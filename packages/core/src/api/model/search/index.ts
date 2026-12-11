/**
 * search 域数据契约出口（`@novel-master/core/model/search`）：搜索引擎模板
 * 与配置 store 的形态类型、出厂模板常量（layer-exports-plan §3.1 根出口表
 * mdl 段）。模板校验 / curl 导入走 `@novel-master/core/service/search`；
 * store 实例是登记表行，经 `@novel-master/core/registry` 取。
 *
 * @module api/model/search
 */

export type { SearchEngineTemplate, CustomEngineDef } from "./search-engine-template.js";
export type { SearchConfigPublic, SearchConfigStore } from "./search-config-store.js";
export { PRESET_ENGINE_TEMPLATES } from "./preset-templates.js";
