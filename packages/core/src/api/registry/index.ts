/**
 * 核心包登记表出口（`@novel-master/core/registry`，取代 `./factory`）：登记表
 * 实例、装配集合类型（core-set.port.ts）与密钥加密零件的启动装配对象
 * （secret-cipher-startup.ts：SecretCipherStartup.create 按平台取零件——两端装条目前必须调，不转出别的）。引擎 LazyRegistry 与取件器类型走
 * `@novel-master/core/common`；行表 coreRows 是模块内实现细节，不经此面。
 *
 * @module api/registry
 */

export { CoreServices } from "./core-services.js";
export type { CoreSet, CoreEntries, CoreRows } from "./core-set.port.js";
export { SecretCipherStartup } from "./secret-cipher-startup.js";
