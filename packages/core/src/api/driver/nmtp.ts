/**
 * NMTP (Novel Master Tokenizer Protocol)：家族计数器注册中心与注册口类型。
 *
 * 驱动包装配时经 {@link TokenizerFamilyRegistry.mount} 携带 driverName 注册家族
 * 计数器；工厂/L2 缓存端口注册口类型只从此入口导出（跨包注册方的类型来源；
 * TokenCounter/TokenCountReading 等计数契约走 `@novel-master/core/tokenizer`）。
 *
 * @module api/driver/nmtp
 */

export { TokenizerFamilyRegistry } from "../../internal/domain/manager/tokenizer/family-registry.manager.js";
export type { TokenCounterFactory, TokenCounterFactoryDeps } from "../../internal/domain/repo/tokenizer/port/tokenizer-family-registry.port.js";
export type { TokenChunkCachePort } from "../../internal/domain/repo/tokenizer/port/token-chunk-cache.port.js";
