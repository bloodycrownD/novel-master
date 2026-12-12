/**
 * NMTP (Novel Master Tokenizer Protocol)：家族计数器注册中心与计数契约
 * （`@novel-master/core/driver/nmtp`）。
 *
 * 驱动包装配收登记表 `tokenizerFamilyRegistry` 行实例（两端装配经
 * `CoreServices.get` 取当代常驻行传入 register），经它的 `mount` 携带 driverName
 * 注册家族计数器；计数契约（TokenCounter / TokenCountReading / 取消哨兵 /
 * 近似折算比）与编码表注册是驱动包与三端共用的面（layer-exports-plan §3.2
 * tokenizer 行 drv 段）。数据契约走 `@novel-master/core/model/tokenizer`；
 * 用量读口走 `@novel-master/core/service/tokenizer`。
 *
 * @module api/driver/nmtp
 */

export type { TokenizerFamilyRegistry } from "../../internal/domain/repo/tokenizer/port/tokenizer-family-registry.port.js";
export type { TokenCounterFactory, TokenCounterFactoryDeps } from "../../internal/domain/repo/tokenizer/port/tokenizer-family-registry.port.js";
export { FamilyRegistryContainer } from "../../internal/domain/manager/tokenizer/family-registry.manager.js";
export type { TokenChunkCachePort } from "../../internal/domain/repo/tokenizer/port/token-chunk-cache.port.js";
export type { TokenCounter, TokenCountReading } from "../../internal/domain/repo/tokenizer/port/token-counter.port.js";
export { TokenCountCancelledError } from "../../internal/domain/repo/tokenizer/port/token-cancel.port.js";
export type { TokenizerFamily } from "../../internal/domain/model/tokenizer/tokenizer-family.js";
export {
    CHARACTERS_PER_TOKEN_RATIO,
} from "../../internal/domain/component/tokenizer/heuristic-token-counter.js";
export {
    TokenizerFamilyResolver,
} from "../../internal/domain/component/tokenizer/resolve-tokenizer-family.js";
export {
    EncodingRegistry,
    type EncodingHandle,
} from "../../internal/infra/tokenizer/encoding-registry.js";
