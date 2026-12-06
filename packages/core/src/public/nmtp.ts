/**
 * NMTP (Novel Master Tokenizer Protocol)：家族计数器注册中心与注册口类型。
 *
 * 驱动包装配时经 {@link TokenizerFamilyRegistry.mount} 携带 driverName 注册家族
 * 计数器；工厂/模型上下文/L2 缓存端口三个注册口类型只从此入口导出（跨包注册
 * 方的类型来源）。
 *
 * @module public/nmtp
 */

export { TokenizerFamilyRegistry } from "../domain/manager/tokenizer/family-registry.manager.js";
export type { TokenCounter, TokenCountReading } from "../domain/repo/tokenizer/port/token-counter.port.js";
export type { TokenCounterFactory, TokenCounterFactoryDeps, TokenCounterModelContext } from "../domain/repo/tokenizer/port/tokenizer-family-registry.port.js";
export type { TokenChunkCachePort } from "../domain/repo/tokenizer/port/token-chunk-cache.port.js";
