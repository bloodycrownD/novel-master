/**
 * RN 编码表单例子入口（Metro / Metro 免 RN 运行时依赖的纯逻辑侧）。
 *
 * 单独开一个子路径而不是并进主入口：主入口会连带拉进 `android-native-bridge`
 * → `react-native`，而 app 侧只想复用「按编码名单例 + 真分词器计数」这部分纯
 * 逻辑（`stream-token-estimator` / `chat-prompt-tokens`），不该为此把 RN 运行时
 * 和原生模块拖进服务层与它们的单测。
 *
 * @module tokenizer-driver-rn/encoding
 */

export {
    EncodingCache,
    type RnEncodingName,
    type RnTokenEncoding,
} from "./impl/encoding-cache.js";

import { TokenizerFamilyResolver } from "@novel-master/core/tokenizer";
import { mapVendorModelIdToTiktokenModel } from "@novel-master/core/nmtp";
import { getEncodingNameForModel } from "js-tiktoken/lite";
import type { RnEncodingName } from "./impl/encoding-cache.js";

// nm-style 注记：文件名 encoding.ts 的主体就是「编码名解析」，裸函数收进同主体
// object namespace（p24 顶层裸函数收口；const 对象形态与 core 各 namespace 一致）；
// resolve = 三态精确解析，resolveWithFallback = 兜底口径。
/** 编码名三态：undefined = 模型名不被认识，null = 认识但出界（p50k/r50k 域）。 */
type MaybeRnEncoding = RnEncodingName | null | undefined;

/**
 * 问一次 tiktoken 官方模型→编码映射（gpt 系「用哪张编码表」的第一跳；
 * 查表是 tiktoken 计数器的内部细节，经 public/nmtp 单源取用，D3）。
 *
 * 返回值三态：`undefined` = 模型名**不被认识**（调用方可换名字再问）；
 * `null` = 认识但表不在本驱动两表域（p50k / gpt2 / r50k…，**出界**，换名字再问
 * 也没有意义——那是在改写模型的真实编码）；`RnEncodingName` = 两表域内命中。
 */
function tryResolve(model: string): MaybeRnEncoding {
    try {
        // getEncodingNameForModel 的入参类型是字面量模型名联合，vendor 侧是任意
        // 字符串（未知模型会抛错）——按 never 传入、异常兜底。
        const name = getEncodingNameForModel(model as never);
        return name === "cl100k_base" || name === "o200k_base" ? name : null;
    } catch {
        return undefined;
    }
}

/** vendorModelId → 本驱动编码名的解析口（两跳解析单源）。 */
export const Encoding = {
    /**
     * vendorModelId → 本驱动编码名（限定 cl100k_base / o200k_base 两值），出界或不
     * 认识返回 null。
     *
     * 解析顺序：先拿 vendorModelId 直查官方映射（能命中 `gpt-4o` / `gpt-4` 这类标准
     * id），不认识（如 `openai/` vendor 前缀形态）才经 core 的 `mapVendorModelIdToTiktokenModel`
     * 改写后再问一次，且第二跳仅对 tiktoken 家族放行。**直查认识但出界时立即返回
     * null**：core 的映射会把 `text-davinci-003`（真 p50k 模型）改写成 `gpt-3.5-turbo`
     * （cl100k），若继续走第二跳，等于拿 cl100k 冒充 p50k 的精确读数。
     *
     * 返回 null = 出界编码（p50k/r50k 域）或两跳都解析不出——精确档调用方按它落
     * cl100k 兜底、报 heuristic，不冒充精确（spec P1-1：不引 p50k/r50k ranks 是刻意的
     * Metro 包体取舍）。
     */
    resolve(vendorModelId: string): RnEncodingName | null {
        const trimmed = vendorModelId.trim();
        if (trimmed.length === 0) {
            return null;
        }
        const direct = tryResolve(trimmed);
        if (direct === undefined && TokenizerFamilyResolver.resolve(trimmed, "auto") === "tiktoken") {
            const mapped = tryResolve(mapVendorModelIdToTiktokenModel(trimmed));
            if (mapped !== undefined) {
                return mapped;
            }
        }
        return direct ?? null;
    },

    /**
     * vendorModelId → 编码名的**兜底口径**：恒返回两值之一，解析不出/出界一律落
     * cl100k 近似。供 mobile 实时速率估算链路（stream-token-estimator）使用——那条
     * 链路对非 tiktoken 家族本来就用 cl100k 近似估算，不存在「冒充精确」问题。
     */
    resolveWithFallback(vendorModelId: string): RnEncodingName {
        return Encoding.resolve(vendorModelId) ?? "cl100k_base";
    },
} as const;
