/**
 * 家族计数器注册中心端口（repo/port，取代旧 token-counter-registry.port）。
 *
 * 契约边界（2026-12-06 拍板）：计数器只做「输入内容，返回 token 数」——
 * `countText` 纯文本单参；编码表选择、切块与 L2 缓存消费都是实现细节（经
 * 构造注入），快/慢缓存与取消归属由 manager 编排。
 *
 * @module domain/repo/tokenizer/port/tokenizer-family-registry.port
 */

import type { TokenCounter } from "./token-counter.port.js";
import type { TokenChunkCachePort } from "./token-chunk-cache.port.js";
import type { TokenizerFamily } from "@/internal/domain/model/tokenizer/tokenizer-family.js";
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";

/** 计数器构造时的模型上下文（manager 解析后传入；不需要的家族忽略）。 */
export interface TokenCounterModelContext {
    readonly vendorModelId: string;
    readonly tokenizerOverride: TokenizerOverride;
    /** 取消归属信息源（RN 原生档绑定过桥 requestId 用；缺省 = 不可取消轮）。 */
    readonly sessionId?: string;
}

/** 计数器工厂入参：模型上下文 + manager 注入的 L2 块缓存端口（scope 已拼好绑定）。 */
export interface TokenCounterFactoryDeps {
    readonly model: TokenCounterModelContext;
    /** manager 注入的 L2 块缓存端口；实现自行决定是否切块消费（原生档不消费）。 */
    readonly chunks?: TokenChunkCachePort;
}

/**
 * 家族计数器工厂：返回构造时绑定好身份（编码表在构造时选定）的实例。
 * gpt 系「用哪张编码表」的两跳解析内聚在这里（调用方不可见，D3）。
 */
export type TokenCounterFactory = (deps: TokenCounterFactoryDeps) => TokenCounter;

/** 家族计数器注册中心（repo）：驱动包在装配时注册，core 只认契约。 */
export interface TokenizerFamilyRegistry {
    /**
   * 计数器身份段（L1/L2 scope 拼装用）：驱动 register 时携带，registry 单例只读
   * 暴露；现值 "node"/"rn"。缺了它 L1 上移即 scope 断源——同模型同 override 同家族
   * 的 node/rn 键会混用（两端计数口径不同，互相命中错档读数）。
   */
    readonly driverName: string;
    /**
   * 按家族取计数器：解析/构造在 manager 侧的 count 次内完成，返回的实例已绑定
   * 编码表与缓存端口；未注册返回 null（manager 回落 approximation）。
   */
    forFamily(family: TokenizerFamily, deps: TokenCounterFactoryDeps): TokenCounter | null;
    /** 默认 gpt 近似兜底（core 字符折算；驱动注册的 heuristic 工厂产物经 forFamily("heuristic", deps) 取得）。 */
    readonly approximation: TokenCounter;
    /** 分词器偏好 override（既有装配保留：desktop 注 prefs 读口，mobile 注会话 pref）。 */
    getTokenizerOverride?(): Promise<TokenizerOverride>;
    /** 平台取消能力（RN 注入桥的 cancelSessionCounts；desktop 缺省）。 */
    cancelSessionCounts?(sessionId: string): void;
}
