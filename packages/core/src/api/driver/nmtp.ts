/**
 * NMTP (Novel Master Tokenizer Protocol)：分词计算驱动端口与登记入口
 * （`@novel-master/core/driver/nmtp`）。
 *
 * 驱动只是「各平台不一样的能力」：本文件只写端口和登记入口，实现在驱动小包
 * （tokenizer-driver-node / tokenizer-driver-rn），启动装配经
 * {@link TokenizerRegistry.mount} 携带 driverName 注册家族计数器；无驱动时
 * 登记表预注册 core 字符折算 approximation，`approximation` 恒可用；对外接口
 * 里不出现任何具体实现。数据契约与计数要用的消息类型走
 * `@novel-master/core/model/tokenizer`（ChatTokenMessage 在此转出）；用量读口
 * 不再由驱动直取核心服务登记表——收窄成 {@link TokenizerPromptUsage} 窄口，
 * 由装配方挂载时递进；编码表注册（EncodingRegistry）、家族解析
 * （TokenizerFamilyResolver）与字符折算兜底（HeuristicTokenCounter、
 * CHARACTERS_PER_TOKEN_RATIO）是通用件，走 `@novel-master/core/common`。
 *
 * @module api/driver/nmtp
 */

import { HeuristicTokenCounter } from "@/api/common/tokenizer/heuristic-token-counter.js";
import type { ChatTokenMessage } from "@/api/model/tokenizer/chat-token-message.js";
import type { TokenChunkCachePort } from "@/api/model/tokenizer/token-chunk-cache.js";
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";

/** Supported tokenizer families plus heuristic fallback（2026-12 收窄：移除九个低频家族，见 resolve-tokenizer-family）. */
// 自 internal/domain/model/tokenizer/tokenizer-family.ts 逐字搬入（驱动系统整改：分词器家族纯类型随端口进驱动出口）。
export type TokenizerFamily =
    | "heuristic"
    | "tiktoken"
    | "claude"
    | "gemma"
    | "qwen2"
    | "deepseek"
    | "glm";

/** Implementation kind for observability (CLI stderr, debug). */
export type TokenCounterKind = TokenizerFamily;

/** 一次计数读数。estimated=false 仅当读数来自该家族自己的真分词器。 */
// 自 internal/domain/repo/tokenizer/port/token-counter.port.ts 连同 TokenCounter 逐字搬入（驱动系统整改：端口直接写驱动出口）。
export interface TokenCountReading {
    readonly tokenCount: number;
    readonly estimated: boolean;
}

/** 家族计数器契约（repo）：一个家族一个实现；实现方可以是纯 JS、词表资产或原生桥。 */
export interface TokenCounter {
    /** 本实现注册的家族。 */
    readonly family: TokenizerFamily;
    /**
   * 纯文本计数。实现方自行保证防 O(len²)（分块/增量）与取消穿透（C1/C3）：
   * 计数被取消时以 `TokenCountCancelledError` 沿异常通道穿透，**任何实现不得把
   * 取消吞成兜底重算**。
   */
    countText(text: string): Promise<TokenCountReading>;
}

/** 原生计数被取消。沿异常通道穿透，manager 与计数器实现均不得 catch 成兜底（C3）。 */
// 自 internal/domain/repo/tokenizer/port/token-cancel.port.ts 逐字搬入（驱动系统整改：取消哨兵随端口进驱动出口）。
export class TokenCountCancelledError extends Error {}

/** L2 块缓存端口（定义体住 api/model/tokenizer/token-chunk-cache.ts，模型层数据契约；此处转出保持驱动出口面）。 */
export type { TokenChunkCachePort };

/** 计数消息契约（定义体住 api/model/tokenizer/chat-token-message.ts；驱动小包的
 * web 计数件与 {@link TokenizerPromptUsage} 的包装返回都用它，从驱动出口转出——
 * 驱动不再引 `@novel-master/core/model/tokenizer`）。 */
export type { ChatTokenMessage };

/** 计数器构造时的模型上下文（manager 解析后传入；不需要的家族忽略）。 */
// 自 internal/domain/repo/tokenizer/port/tokenizer-family-registry.port.ts 连同工厂入参与工厂类型逐字搬入（驱动系统整改：端口直接写驱动出口）。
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

/**
 * 驱动计数要用的 promptUsage 服务窄口：api/driver 只许引用 api/common 与 api/model，
 * promptUsage 的服务端口住 api/service 不能整张引——按驱动实现实调的两个方法就地
 * 声明（core 侧的对应实现就是 `TokenizerTextCount.count` 与
 * `OpenAiStyleMessageCount.wrapSerializedPromptAsSystemMessage` 的逐字转调）。
 * 值由装配方挂载时经驱动小包 register 入口递进（驱动系统收口：驱动不取服务登记表）。
 */
export interface TokenizerPromptUsage {
    /** 整段文本按注入的编码器计数（增量计数器口径）。 */
    countText(encode: (text: string) => number, text: string): number;
    /** 串行 prompt 包装成 system 消息（overhead 公式与 web 计数件共用）。 */
    wrapSerializedPromptAsSystemMessage(serialized: string): ChatTokenMessage;
}

/** `mount` 装配入参：字段提供即覆盖、未提供保留旧值（驱动 register 与两端 runtime 注入能力槽可任意先后）。 */
export interface MountTokenizerFamilyRegistryDeps {
    /** 驱动身份段（L1/L2 scope 拼装用；现值 "node"/"rn"）。 */
    readonly driverName?: string;
    /** 本次装配要注册的家族计数器工厂（同家族覆盖）。 */
    readonly factories?: Readonly<Partial<Record<TokenizerFamily, TokenCounterFactory>>>;
    /** 分词器偏好 override 读口（desktop 注 prefs，mobile 注会话 pref）。 */
    readonly getTokenizerOverride?: () => Promise<TokenizerOverride>;
    /** 平台取消能力（RN 注入桥的 cancelSessionCounts）。 */
    readonly cancelSessionCounts?: (sessionId: string) => void;
}

/** 登记表模块级共享状态（原 FamilyRegistryContainer 的私有字段与能力槽；mount 覆盖、clearForTests 复位）。 */
interface TokenizerRegistryState {
    /** 家族计数器工厂表：预注册 core 字符折算工厂，无驱动时 `forFamily("heuristic", deps)` 仍可用。 */
    factories: Partial<Record<TokenizerFamily, TokenCounterFactory>>;
    /** 驱动身份段（mount 注入、clearForTests 清空；经取值属性只读暴露）。 */
    driverName: string;
    /** 能力槽：注入即有值、缺省 undefined（消费方经 `?.` 调用）。 */
    getTokenizerOverride: (() => Promise<TokenizerOverride>) | undefined;
    cancelSessionCounts: ((sessionId: string) => void) | undefined;
}

const registryState: TokenizerRegistryState = {
    factories: { heuristic: () => new HeuristicTokenCounter() },
    driverName: "",
    getTokenizerOverride: undefined,
    cancelSessionCounts: undefined,
};

/**
 * 分词计算驱动登记入口（自 FamilyRegistryContainer 逐字搬成模块级常量状态，
 * 沿用 create-driver-registry 的容器语义：注册表住模块级状态，同家族重复注册
 * = 覆盖）。core 消费方直接 import 本常量用；登记行 `tokenizerFamilyRegistry`
 * 退役。
 */
export const TokenizerRegistry = {
    /**
   * 计数器身份段（L1/L2 scope 拼装用）：驱动 mount 时携带，取值属性只读暴露；
   * 现值 "node"/"rn"。缺了它 L1 上移即 scope 断源——同模型同 override 同家族
   * 的 node/rn 键会混用（两端计数口径不同，互相命中错档读数）。
   */
    get driverName(): string { return registryState.driverName; },
    /** 默认 gpt 近似兜底（core 字符折算；驱动注册的 heuristic 工厂产物经 forFamily("heuristic", deps) 取得）。 */
    approximation: new HeuristicTokenCounter() as TokenCounter,
    /** 分词器偏好 override（既有装配保留：desktop 注 prefs 读口，mobile 注会话 pref）。 */
    get getTokenizerOverride(): (() => Promise<TokenizerOverride>) | undefined { return registryState.getTokenizerOverride; },
    /** 平台取消能力（RN 注入桥的 cancelSessionCounts；desktop 缺省）。 */
    get cancelSessionCounts(): ((sessionId: string) => void) | undefined { return registryState.cancelSessionCounts; },

    mount(deps: MountTokenizerFamilyRegistryDeps): void {
        if (deps.driverName != null) {
            registryState.driverName = deps.driverName;
        }
        if (deps.factories != null) {
            Object.assign(registryState.factories, deps.factories);
        }
        if (deps.getTokenizerOverride !== undefined) {
            registryState.getTokenizerOverride = deps.getTokenizerOverride;
        }
        if (deps.cancelSessionCounts !== undefined) {
            registryState.cancelSessionCounts = deps.cancelSessionCounts;
        }
    },

    /**
   * 按家族取计数器：解析/构造在 manager 侧的 count 次内完成，返回的实例已绑定
   * 编码表与缓存端口；未注册返回 null（manager 回落 approximation）。
   */
    forFamily(family: TokenizerFamily, deps: TokenCounterFactoryDeps): TokenCounter | null {
        const factory = registryState.factories[family];
        return factory != null ? factory(deps) : null;
    },

    /**
   * 测试用：复位驱动身份、能力槽与家族表（保留 core 字符折算预注册）。
   * nm-style: keep-public — TokenizerRegistry 登记表的测试复位口，复位模块级
   * 共享可变状态（factories 表 / driverName / 能力槽）；唯一生产引用是
   * tokenizer-driver-node 的测试装配入口 register-for-tests，跨包复位语义无法内联。
   */
    clearForTests(): void {
        registryState.factories = { heuristic: () => new HeuristicTokenCounter() };
        registryState.driverName = "";
        registryState.getTokenizerOverride = undefined;
        registryState.cancelSessionCounts = undefined;
    },
};
