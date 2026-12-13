/**
 * search 域数据契约出口（`@novel-master/core/model/search`）：搜索引擎模板
 * 与对外配置 DTO、出厂模板常量（layer-exports-plan §3.1 根出口表
 * mdl 段）。模板校验 / curl 导入走 `@novel-master/core/service/search`；
 * 配置读写经 `SearchConfigService` 服务端口（store 存储读口契约真源在
 * manager/tool/search/search-config.manager.ts，不出厂）。
 *
 * @module api/model/search
 */

export type { SearchEngineTemplate, CustomEngineDef } from "./search-engine-template.js";
export type { SearchConfigPublic } from "./search-config-store.js";
export { PRESET_ENGINE_TEMPLATES } from "./preset-templates.js";
