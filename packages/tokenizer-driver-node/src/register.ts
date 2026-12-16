/**
 * NMTP Node driver registration——家族计数器注册进 core 契约（一个家族一个实现，
 * 「注册了谁」就是路由表；driverName "node" 是 L1/L2 scope 的身份段）。
 *
 * 注册时自暖默认编码表（cl100k）：消费方零改动语义——原 desktop 启动路径的空闲
 * 预热挪进驱动，三条硬约束不变：① try/catch 静默——预热失败绝不影响启动，读数
 * 照走既有降级路径；② 不阻塞启动——只挂 `setTimeout`、不 `await`；③ 编码表经
 * core `encoding-registry` 的 `enc:<encodingName>` 单键空间，精确档与兜底档共享
 * 这张预热表。
 *
 * @module register
 */

import { type TokenCounterFactory, type TokenizerFamily, type TokenizerPromptUsage, TokenizerRegistry } from "@novel-master/core/driver/nmtp";
import { ApproximationCounter } from "./impl/approximation-counter.js";
import { EncodingCache } from "./impl/encoding-cache.js";
import { SentencepieceFamilyCounter } from "./impl/sentencepiece-family-counter.js";
import { TiktokenFamilyCounter } from "./impl/tiktoken-family-counter.js";
import { usePromptUsage } from "./impl/prompt-usage.js";
import { WebTokenizerFamilyCounter, type WebTokenizerFamily } from "./impl/web-tokenizer-family-counter.js";
import { NodeTokenizerLoader } from "./node-tokenizer-loader.js";

export const NODE_DRIVER_NAME = "node";

export interface RegisterTokenizerNodeDriverOptions {
    /** 家族计数器注册中心（core 驱动登记表常量 TokenizerRegistry；缺省 = 驱动自己 mount 该常量）。 */
    readonly registry?: typeof TokenizerRegistry;
    readonly assetsRoot?: string;
    /** promptUsage 窄口（驱动系统收口：驱动不取服务登记表，装配方挂载时递进；
     * desktop 从 CoreServices.get("promptUsageService") 取；缺省走 impl 的 core/common 同源零件兜底）。 */
    readonly promptUsage?: TokenizerPromptUsage;
}

/** web 家族共用一个实现类，注册表按家族各挂一份工厂（按 family 选资产）。 */
function webFamilyFactory(family: WebTokenizerFamily): TokenCounterFactory {
    return () => new WebTokenizerFamilyCounter(family);
}

/** node 驱动的家族路由表：tiktoken / web 四家族 / gemma(SP) / heuristic 兜底。 */
const familyFactories: Partial<Record<TokenizerFamily, TokenCounterFactory>> = {
    heuristic: (deps) => new ApproximationCounter(deps.chunks),
    tiktoken: (deps) => new TiktokenFamilyCounter(deps),
    gemma: () => new SentencepieceFamilyCounter(),
    claude: webFamilyFactory("claude"),
    qwen2: webFamilyFactory("qwen2"),
    deepseek: webFamilyFactory("deepseek"),
    glm: webFamilyFactory("glm"),
};

// nm-style 注记：文件名 register 太泛，按成员主体起名（TokenizerNodeRegister）。
export const TokenizerNodeRegister = {
    /** Registers the Node tokenizer driver and installs the filesystem asset loader. */
    register: (options: RegisterTokenizerNodeDriverOptions): void => {
        const root = options.assetsRoot ?? NodeTokenizerLoader.defaultAssetsRoot();
        NodeTokenizerLoader.set(NodeTokenizerLoader.create(root));
        // 字段提供即覆盖、未提供保留旧值（与 mount deps 同款语义）。
        if (options.promptUsage != null) {
            usePromptUsage(options.promptUsage);
        }
        (options.registry ?? TokenizerRegistry).mount({ driverName: NODE_DRIVER_NAME, factories: familyFactories });
        // 启动预热：启动路径走完后空闲时段建 cl100k 表，避免第一次兜底读数在主进程
        // 同步阻塞 ~250ms（stream-metrics-native `agile-3`）；失败静默，读数路径自会再试。
        setTimeout(() => {
            try {
                EncodingCache.getDefault();
            } catch {
                // 静默吞掉：预热只是「提前把表建好」，失败时兜底路径会自己再试一次。
            }
        }, 0);
    },
} as const;
