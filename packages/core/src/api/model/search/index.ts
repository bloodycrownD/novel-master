/**
 * search 域数据契约出口（`@novel-master/core/model/search`）：搜索引擎模板
 * 与配置 store 的形态类型、出厂模板常量（layer-exports-plan §3.1 根出口表
 * mdl 段）。模板校验 / curl 导入走 `@novel-master/core/service/search`；
 * store 装配走 `@novel-master/core/factory`。
 *
 * @module api/model/search
 */

export type { SearchEngineTemplate, CustomEngineDef } from "@/internal/domain/component/tool/search/types.js";
export type { SearchConfigPublic, SearchConfigStore } from "@/internal/domain/manager/tool/search/search-config.manager.js";
export { PRESET_ENGINE_TEMPLATES } from "@/internal/domain/component/tool/search/preset-templates.js";
