/**
 * 启发式 token 估算的桌面渲染层镜像件（X1：renderer 严禁 import core）。
 *
 * 与 core `api/common/token-estimate/token-feature-buckets.ts` 的
 * `TokenEstimateBucket` / `TokenEstimateRates` / `TOKEN_ESTIMATE_START_RATES` /
 * `estimateRaw` 同名同义；分类口径与权重语义逐字对齐（镜像一致性测试
 * `test/token-estimate-mirror.test.ts` 钉住两边同输入同结果）。
 * 改任一份必须同步另一份。
 *
 * 权重来源：`TokenEstimateRates` 由主进程随统计响应下发
 * （`PromptChatTokenStatsResponse.rates`，模型累加器解出、没学过时是 gpt 起点权重）；
 * 渲染层在权重未到位时直接用 `TOKEN_ESTIMATE_START_RATES` 做流式增量估算。
 */

/** 特征桶名；前七项是字符桶（`other` 按 UTF-8 字节计），后两项是结构开销。 */
export type TokenEstimateBucket = "han" | "latin" | "digit" | "hangul" | "cyrillic" | "emoji" | "other" | "message" | "image";

/** 每桶 token 权重（`other` 桶的权重单位是「每 UTF-8 字节」）。 */
export type TokenEstimateRates = Record<TokenEstimateBucket, number>;

/** 起点权重（与 core `TOKEN_ESTIMATE_START_RATES` 同一份）：权重未到位时的增量估算权重。 */
export const TOKEN_ESTIMATE_START_RATES: TokenEstimateRates = { han: 0.9369, latin: 0.2272, digit: 0.8867, hangul: 0.7902, cyrillic: 0.2831, emoji: 2.2016, other: 0.1561, message: 4, image: 1000 };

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

/** emoji = 表象符号、杂项符号、丁巴特（Regional Indicator 落在 0x1f000-0x1faff 段内）。 */
const EMOJI_RANGES: readonly CodePointRange[] = [[0x1f000, 0x1faff], [0x2600, 0x26ff], [0x2700, 0x27bf]];

/** 表情序列的延续码点：ZWJ、变体选择器、肤色修饰符、Regional Indicator——出现在表情簇内部时不另计数。 */
const EMOJI_TAIL_RANGES: readonly CodePointRange[] = [[0x200d, 0x200d], [0xfe0e, 0xfe0f], [0x1f3fb, 0x1f3ff], [0x1f1e6, 0x1f1ff]];

/** 码点是否落在闭区间表内。 */
function inRanges(cp: number, ranges: readonly CodePointRange[]): boolean {
    return ranges.some(([lo, hi]) => cp >= lo && cp <= hi);
}

/**
 * 文本 → 九桶计数：只填七个字符桶，`message` / `image` 为 0。按码点遍历
 * （代理对算一个），空白跳过，`other` 累加 UTF-8 字节数。表情簇（ZWJ
 * 家庭、国旗、肤色修饰）整簇只算一个：簇内的延续码点不计数，ZWJ 之后
 * 跟着的成员 emoji 也不另计数，簇外相邻的 emoji 照常各自计数。
 */
// nm-style: keep-local — 镜像不变量：本件与 core TokenFeatureBuckets.countText 同名同构（T-DS5 以「桶计数」为对齐单元逐段对拍），内联进 estimateRaw 会断开两份实现的对应关系，镜像漂移无从对账。
function countText(text: string): Record<TokenEstimateBucket, number> {
    const counts: Record<TokenEstimateBucket, number> = { han: 0, latin: 0, digit: 0, hangul: 0, cyrillic: 0, emoji: 0, other: 0, message: 0, image: 0 };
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
        if (cp >= 0x30 && cp <= 0x39) { counts.digit += 1; }
        else if (inRanges(cp, HAN_RANGES)) { counts.han += 1; }
        else if (cp >= 0x20 && cp <= 0x24f) { counts.latin += 1; }
        else if (inRanges(cp, HANGUL_RANGES)) { counts.hangul += 1; }
        else if (cp >= 0x400 && cp <= 0x52f) { counts.cyrillic += 1; }
        else if (isEmojiMain) { emojiRun = true; counts.emoji += 1; }
        else {
            // other 按 UTF-8 字节计（未入桶文字走字节级 BPE 兜底，≈1 token/字节）
            let bytes = 4;
            if (cp <= 0x7f) { bytes = 1; }
            else if (cp <= 0x7ff) { bytes = 2; }
            else if (cp <= 0xffff) { bytes = 3; }
            counts.other += bytes;
        }
    }
    return counts;
}

/**
 * 无状态估算：不取整、不设下限，给流式指标条的增量估算逐段累加用。
 * 权重下限截到 0——病态拟合出负权重时，更多文本绝不能估出更少 token。
 */
export const estimateRaw = (text: string, rates: TokenEstimateRates): number => {
    const counts = countText(text);
    let sum = 0;
    for (const bucket of Object.keys(counts) as readonly TokenEstimateBucket[]) { sum += Math.max(0, rates[bucket]) * counts[bucket]; }
    return sum;
};
