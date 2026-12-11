/**
 * 核心包登记表出口（`@novel-master/core/registry`，取代 `./factory`）：登记表
 * 实例、装配集合类型（core-set.port.ts）与 SKSP 平台启动装配两个函数
 * （sksp-startup.ts），不转出别的。引擎 LazyRegistry 与取件器类型走
 * `@novel-master/core/common`；行表 coreRows 是模块内实现细节，不经此面。
 *
 * @module api/registry
 */

export { CoreServices } from "./core-services.js";
export type { CoreSet, CoreEntries, CoreRows } from "./core-set.port.js";
export { resolvePlatformDriverName, registerPlatformDriver } from "./sksp-startup.js";
