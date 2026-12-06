/**
 * NMTP (Novel Master Tokenizer Protocol)：家族计数器注册中心、注册口类型与驱动专用 helper。
 *
 * 驱动包装配时经 {@link TokenizerFamilyRegistry.mount} 携带 driverName 注册家族
 * 计数器；工厂/模型上下文/L2 缓存端口三个注册口类型只从此入口导出（跨包注册
 * 方的类型来源）。`mapVendorModelIdToTiktokenModel` 是 tiktoken 计数器的内部
 * 细节（D3：调用方不可见），驱动专用再导出——app 侧无可达路径。
 *
 * @module public/nmtp
 */

export { TokenizerFamilyRegistry } from "../domain/manager/tokenizer/family-registry.manager.js";
export type { TokenCounter, TokenCountReading } from "../domain/repo/tokenizer/port/token-counter.port.js";
export type { TokenCounterFactory, TokenCounterFactoryDeps, TokenCounterModelContext } from "../domain/repo/tokenizer/port/tokenizer-family-registry.port.js";
export type { TokenChunkCachePort } from "../domain/repo/tokenizer/port/token-chunk-cache.port.js";
export { mapVendorModelIdToTiktokenModel } from "../domain/component/tokenizer/resolve-tokenizer-family.js";
