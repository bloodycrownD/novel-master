/**
 * 启发式 token 估算的特征层：九桶分类、特征提取、无状态估算。
 *
 * 纯函数、无状态、两端可用（桌面渲染层与手机端经 `@novel-master/core/common`
 * 取同一份实现）；在线拟合（岭回归累加器）住 `internal/infra/token-estimator`。
 *
 * 模型：`token ≈ Σ 桶权重 × 桶计数`。九桶中七个字符桶按字符计，唯 `other`
 * 按 UTF-8 字节计——未入桶文字按字节级 BPE 兜底（≈ 1 token/字节），字节数
 * 比字符数更贴近它们的真实开销；`message` 是消息条数、`image` 是图片张数。
 *
 * 分类口径（token-calibrator gpt 条目同源，两处按本项目拍板偏离）：
 * - 数字进 `digit`；CJK 统一表意文字**与日文假名**进 `han`；谚文进 `hangul`；
 *   西里尔进 `cyrillic`；表情符号（含 ZWJ 序列、国旗、变体选择器等多码点
 *   序列，整簇只算一个）进 `emoji`。
 * - **空白不计数**（calibrator 把空格并进 latin，这里按拍板排除）。
 * - `latin` = 可打印 ASCII + Latin-1 Supplement + Latin Extended-A（含标点，
 *   起点权重按英文连空格标点一起标定）；其余文字按 UTF-8 字节进 `other`。
 *
 * @module api/common/token-estimate/token-feature-buckets
 */

import type { LlmToolDefinition } from "@/api/model/llm/index.js";
import type { NovelMasterChatMessage } from "@/api/model/message/message.js";

/** 特征桶名；前七项是字符桶（`other` 按字节），后两项是结构开销。 */
export type TokenEstimateBucket = "han" | "latin" | "digit" | "hangul" | "cyrillic" | "emoji" | "other" | "message" | "image";

/** 桶顺序即累加器矩阵的行列顺序与拟合样本的特征向量顺序，全链路固定。 */
export const TOKEN_ESTIMATE_BUCKETS: readonly TokenEstimateBucket[] = ["han", "latin", "digit", "hangul", "cyrillic", "emoji", "other", "message", "image"];

/** 每桶 token 权重（`other` 桶的权重单位是「每 UTF-8 字节」）。 */
export type TokenEstimateRates = Record<TokenEstimateBucket, number>;

/**
 * 起点权重（token-calibrator 的 gpt 条目，另补 `message` / `image` 两桶）：
 * 所有模型的先验、零样本兜底，以及流式指标条在模型权重未就位时的增量估算权重。
 */
export const TOKEN_ESTIMATE_START_RATES: TokenEstimateRates = { han: 0.9369, latin: 0.2272, digit: 0.8867, hangul: 0.7902, cyrillic: 0.2831, emoji: 2.2016, other: 0.1561, message: 4, image: 1000 };

/** 一次请求的特征向量（桶计数）。 */
export type TokenFeatureVector = Record<TokenEstimateBucket, number>;

/** 估算视角下的一个工具定义（与 `LlmToolDefinition` 同形、协议无关）。 */
export interface TokenEstimateToolView { name: string; description: string; inputSchema?: unknown }

/** 估算视角下的一次逻辑请求（`LlmChatRequest` 的估算侧窄投影）。 */
export interface TokenEstimateRequestView { system?: string; messages: readonly NovelMasterChatMessage[]; tools?: readonly TokenEstimateToolView[] }

/** 码点闭区间表（[下界, 上界]）。 */
type CodePointRange = readonly [number, number];

/** han = CJK 统一表意文字各平面 + 日文假名（平/片假名主块、片假名扩展、半角片假名）。 */
const HAN_RANGES: readonly CodePointRange[] = [
    [0x3400, 0x4dbf], [0x4e00, 0x9fff], [0xf900, 0xfaff],
    [0x20000, 0x2a6df], [0x2a700, 0x2ebef], [0x2f800, 0x2fa1f], [0x30000, 0x323af],
    [0x3040, 0x309f], [0x30a0, 0x30ff], [0x31f0, 0x31ff], [0xff65, 0xff9f],
];

/** hangul = 谚文音节 + Jamo + 兼容 Jamo。 */
const HANGUL_RANGES: readonly CodePointRange[] = [[0xac00, 0xd7a3], [0x1100, 0x11ff], [0x3130, 0x318f]];

/** emoji = 表象符号、杂项符号、丁巴特（ Regional Indicator 落在 0x1f000-0x1faff 段内）。 */
const EMOJI_RANGES: readonly CodePointRange[] = [[0x1f000, 0x1faff], [0x2600, 0x26ff], [0x2700, 0x27bf]];

/** 表情序列的延续码点：ZWJ、变体选择器、肤色修饰符、Regional Indicator——出现在表情簇内部时不另计数。 */
const EMOJI_TAIL_RANGES: readonly CodePointRange[] = [[0x200d, 0x200d], [0xfe0e, 0xfe0f], [0x1f3fb, 0x1f3ff], [0x1f1e6, 0x1f1ff]];

/** 码点是否落在闭区间表内。 */
function inRanges(cp: number, ranges: readonly CodePointRange[]): boolean {
    return ranges.some(([lo, hi]) => cp >= lo && cp <= hi);
}

/** 把一段文本的字符桶计数叠进特征向量（`message` / `image` 不动）。 */
function addText(features: TokenFeatureVector, text: string): void {
    const counts = TokenFeatureBuckets.countText(text);
    for (const bucket of TOKEN_ESTIMATE_BUCKETS) { features[bucket] += counts[bucket]; }
}

export const TokenFeatureBuckets = {
    /**
   * 把逻辑请求（`LlmChatRequest` 形状）转成估算视图：消息与工具各自收窄成
   * 估算件认识的窄形状，拟合与读取链两侧都经它进估算，不直接依赖请求类。
   */
    requestView(input: { system?: string; history: readonly NovelMasterChatMessage[]; tools?: readonly LlmToolDefinition[] | undefined }): TokenEstimateRequestView {
        return { system: input.system, messages: input.history, tools: input.tools?.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema })) };
    },

    /**
   * 逻辑请求 → 九桶特征向量：system、每条消息的全部文本块（text / thinking /
   * tool_use 的 input / tool_result 内容）、工具定义的 `name + description +
   * inputSchema` 序列化文本都计入；`message` = 消息条数（system 不计）；
   * `image` = attachments 里 `type === "image"` 的数量。
   */
    extractFeatures(view: TokenEstimateRequestView): TokenFeatureVector {
        const features: TokenFeatureVector = { han: 0, latin: 0, digit: 0, hangul: 0, cyrillic: 0, emoji: 0, other: 0, message: 0, image: 0 };
        if (view.system != null) { addText(features, view.system); }
        for (const message of view.messages) {
            features.message += 1;
            for (const block of message.content) {
                if (block.type === "text" || block.type === "thinking") { addText(features, block.text); }
                else if (block.type === "tool_use") { addText(features, JSON.stringify(block.input) ?? ""); }
                else if (block.type === "tool_result") {
                    // tool_result 内容：成功取 value、失败取 error；字符串原样、其余序列化
                    const payload = block.result.ok ? block.result.value : block.result.error;
                    addText(features, typeof payload === "string" ? payload : JSON.stringify(payload) ?? "");
                }
                // redacted_thinking 是原样回传的密文占位，口径不计
            }
            for (const attachment of message.attachments ?? []) {
                if (attachment.type === "image") { features.image += 1; }
            }
        }
        for (const tool of view.tools ?? []) { addText(features, `${tool.name} ${tool.description} ${JSON.stringify(tool.inputSchema ?? null)}`); }
        return features;
    },

    /**
   * 文本 → 九桶计数：只填七个字符桶，`message` / `image` 为 0。按码点遍历
   * （代理对算一个），空白跳过，`other` 累加 UTF-8 字节数。表情簇（ZWJ
   * 家庭、国旗、肤色修饰）整簇只算一个：簇内的延续码点不计数，ZWJ 之后
   * 跟着的成员 emoji 也不另计数，簇外相邻的 emoji 照常各自计数。
   */
    countText(text: string): TokenFeatureVector {
        const features: TokenFeatureVector = { han: 0, latin: 0, digit: 0, hangul: 0, cyrillic: 0, emoji: 0, other: 0, message: 0, image: 0 };
        let emojiRun = false;
        let afterZwj = false;
        for (const ch of text) {
            const cp = ch.codePointAt(0) ?? 0;
            const isEmojiMain = inRanges(cp, EMOJI_RANGES);
            if (emojiRun && (inRanges(cp, EMOJI_TAIL_RANGES) || (isEmojiMain && afterZwj))) {
                if (cp === 0x200d) { afterZwj = true; }
                else if (isEmojiMain) { afterZwj = false; }
                continue;
            }
            emojiRun = false;
            afterZwj = false;
            if (/\s/u.test(ch)) { continue; }
            if (cp >= 0x30 && cp <= 0x39) { features.digit += 1; }
            else if (inRanges(cp, HAN_RANGES)) { features.han += 1; }
            else if (cp >= 0x20 && cp <= 0x24f) { features.latin += 1; }
            else if (inRanges(cp, HANGUL_RANGES)) { features.hangul += 1; }
            else if (cp >= 0x400 && cp <= 0x52f) { features.cyrillic += 1; }
            else if (isEmojiMain) { emojiRun = true; features.emoji += 1; }
            else {
                // other 按 UTF-8 字节计（未入桶文字走字节级 BPE 兜底，≈1 token/字节）
                let bytes = 4;
                if (cp <= 0x7f) { bytes = 1; }
                else if (cp <= 0x7ff) { bytes = 2; }
                else if (cp <= 0xffff) { bytes = 3; }
                features.other += bytes;
            }
        }
        return features;
    },

    /** 特征向量按权重折算 token；权重下限截 0（病态拟合出负权重时，更多文本不能估出更少）。 */
    estimateFeatures(features: TokenFeatureVector, rates: TokenEstimateRates): number {
        let sum = 0;
        for (const bucket of TOKEN_ESTIMATE_BUCKETS) { sum += Math.max(0, rates[bucket]) * features[bucket]; }
        return sum;
    },

    /**
   * 无状态估算：不取整、不设下限，给增量计数器（流式指标条）逐段累加用。
   * 权重下限截到 0——病态拟合出负权重时，更多文本绝不能估出更少 token。
   *
   * nm-style: keep-public — 手机端增量计数器（apps/mobile/src/lib/logic/chat/stream-token-estimator.ts）
   * 的生产入口与公共 API。
   */
    estimateRaw(text: string, rates: TokenEstimateRates): number {
        return TokenFeatureBuckets.estimateFeatures(TokenFeatureBuckets.countText(text), rates);
    },
} as const;
