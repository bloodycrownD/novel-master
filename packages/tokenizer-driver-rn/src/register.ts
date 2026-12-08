/**
 * NMTP React Native driver registration：把家族计数器工厂注册进 core 的
 * `TokenizerFamilyRegistry`（「注册了谁」就是路由表，家族→实现不再有并行集合）。
 *
 * 每个家族一个实现类，各自决定转给 Kotlin 原生还是 JS、失败退到哪一步：
 * tiktoken → TiktokenFamilyCounter（原生 DJL 优先 → js-tiktoken → 近似）；
 * claude/gemma/qwen2/deepseek/glm → NativeFamilyCounter（原生整串优先 →
 * 原生 cl100k 近似 → JS 兜底）；heuristic → ApproximationCounter（原生算力
 * 优先 → JS cl100k → 字符折算）。
 *
 * @module register
 */
import { TokenizerFamilyRegistry } from "@novel-master/core/driver/nmtp";
import type { TokenCounterFactoryDeps } from "@novel-master/core/driver/nmtp";
import type { TokenizerFamily } from "@novel-master/core/driver/nmtp";
import { AndroidNativeBridge } from "./android-native-bridge.js";
import { ApproximationCounter } from "./impl/approximation-counter.js";
import { NativeFamilyCounter } from "./impl/native-family-counter.js";
import { TiktokenFamilyCounter } from "./impl/tiktoken-family-counter.js";

/** 驱动身份段（L1/L2 scope 拼装用；core 单例只读暴露）。 */
const RN_DRIVER_NAME = "rn";

/** WEB 家族的原生计数器工厂（同实现类、家族绑定在构造参数）。 */
const nativeCounter = (family: TokenizerFamily) => (deps: TokenCounterFactoryDeps) => new NativeFamilyCounter(deps, family);

// nm-style 注记：文件名 register 太泛，按成员主体起名（TokenizerRnRegister）。
/** Registers the React Native tokenizer driver (js-tiktoken + Android native bridge). */
export namespace TokenizerRnRegister {
    export function register(): void {
        TokenizerFamilyRegistry.mount({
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
    }
}
