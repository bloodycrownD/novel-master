/**
 * NMTP React Native driver registration：把家族计数器工厂注册进 core 的
 * `TokenizerRegistry` 登记表（「注册了谁」就是路由表，家族→实现不再有并行集合）。
 *
 * 每个家族一个实现类，各自决定转给 Kotlin 原生还是 JS、失败退到哪一步：
 * tiktoken → TiktokenFamilyCounter（原生 DJL 优先 → js-tiktoken → 近似）；
 * claude/gemma/qwen2/deepseek/glm → NativeFamilyCounter（原生整串优先 →
 * 原生 cl100k 近似 → JS 兜底）；heuristic → ApproximationCounter（原生算力
 * 优先 → JS cl100k → 字符折算）。
 *
 * @module register
 */
import type { TokenCounterFactoryDeps, TokenizerPromptUsage, TokenizerRegistry } from "@novel-master/core/driver/nmtp";
import type { TokenizerFamily } from "@novel-master/core/driver/nmtp";
import { AndroidNativeBridge } from "./android-native-bridge.js";
import { ApproximationCounter } from "./impl/approximation-counter.js";
import { NativeFamilyCounter } from "./impl/native-family-counter.js";
import { TiktokenFamilyCounter } from "./impl/tiktoken-family-counter.js";
import { usePromptUsage } from "./impl/prompt-usage.js";

/** 驱动身份段（L1/L2 scope 拼装用；core 单例只读暴露）。 */
const RN_DRIVER_NAME = "rn";

/** register 装配入参（驱动系统收口：promptUsage 由装配方挂载时递进，驱动不取服务登记表）。 */
export interface RegisterTokenizerRnDriverOptions {
    /** promptUsage 窄口（mobile 从 CoreServices.get("promptUsage") 取；缺省走 impl 的 core/common 同源零件兜底）。 */
    readonly promptUsage?: TokenizerPromptUsage;
}

/** WEB 家族的原生计数器工厂（同实现类、家族绑定在构造参数）。 */
const nativeCounter = (family: TokenizerFamily) => (deps: TokenCounterFactoryDeps) => new NativeFamilyCounter(deps, family);

// nm-style 注记：文件名 register 太泛，按成员主体起名（TokenizerRnRegister）。
export const TokenizerRnRegister = {
    /** Registers the React Native tokenizer driver (js-tiktoken + Android native bridge). */
    register: (registry: typeof TokenizerRegistry, options?: RegisterTokenizerRnDriverOptions): void => {
        // 字段提供即覆盖、未提供保留旧值（与 mount deps 同款语义）。
        if (options?.promptUsage != null) {
            usePromptUsage(options.promptUsage);
        }
        registry.mount({
            driverName: RN_DRIVER_NAME,
            factories: {
                claude: nativeCounter("claude"),
                gemma: nativeCounter("gemma"),
                qwen2: nativeCounter("qwen2"),
                deepseek: nativeCounter("deepseek"),
                glm: nativeCounter("glm"),
                tiktoken: (deps) => new TiktokenFamilyCounter(deps),
                heuristic: (deps) => new ApproximationCounter(deps),
            },
            // 平台取消能力槽：app 的取消编排（PreciseUpgrade.cancel）经
            // registry 能力槽下发，不再直引 android-native-bridge。
            cancelSessionCounts: (sessionId) => AndroidNativeBridge.cancelSessionCounts(sessionId),
        });
    },
} as const;
