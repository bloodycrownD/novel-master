/**
 * 滑窗 token 速率纯函数（双端共用，stream-metrics-tokens）。
 *
 * 输入 (tMs, cumulativeTokens) 采样序列与当前时刻，输出最近时间窗口内的
 * 实时速率（token/秒）。选用时间窗口制而非事件 EWMA：慢速流（5 t/s、
 * delta 稀疏）按事件更新会长时间冻结显示。
 *
 * 语义：
 * - 窗口外样本淘汰（仅参与窗口内首样本的选取前被丢弃）；
 * - 未来样本（`tMs > nowMs`，时钟回拨/校正跳变残留）一律不参与窗口，
 *   全部样本都在未来时与「样本不足」同解 → null；
 * - 窗口内样本不足两个、或「当前时刻 − 窗口内首样本」时长非正 → null
 *   （调用方省略速率段，避免除零/首秒抖动）；
 * - 分子 = 窗口内末样本与首样本的累计 token 差（末样本即当前累计值，
 *   暂停期不增长）；分母 = 当前时刻 − 窗口内首样本时刻——暂停期分母
 *   持续增长而分子不变，速率自然衰减趋零，恢复后随新样本回升。
 *
 * 组件侧的采样序列维护（token 变化才记样本、同刻去重、时钟回拨丢弃、
 * 校正点重 seed）由 {@link SlidingTokenRate.createSampler} 封装，双端共用同一语义。
 *
 * @module domain/component/common/sliding-token-rate
 */

// 采样器读口契约住 api/model/chat（对外数据契约）；序列维护实现留本文件。
import type { TokenRateSampler } from "@/api/model/chat/token-rate-sampler.js";

/** 一次速率采样：时刻（毫秒）与该时刻的累计 token 数。 */
interface TokenRateSample {
    readonly tMs: number;
    readonly tokens: number;
}

/** 速率滑窗的默认时长（毫秒）。 */
export const SLIDING_TOKEN_RATE_WINDOW_MS = 2_500;

/** 样本数上限（超长 run 的兜底裁剪；2.5s 窗口 × 250ms 采样 ≈ 10 条在册）。 */
const MAX_RATE_SAMPLES = 512;

/** 末值：窗口以最后一个样本时刻收尾（停顿不拉低；无样本返回 null）。 */
const tailRate = (samples: readonly TokenRateSample[]): number | null => {
    const last = samples[samples.length - 1];
    return last == null ? null : SlidingTokenRate.rate(samples, last.tMs);
};

export const SlidingTokenRate = {
    /**
   * 计算滑窗 token 速率（token/秒）；样本不足或时长非正时返回 null。
   *
   * 序列按 tMs 升序（采样器保证）；未来样本（`tMs > nowMs`）不参与窗口，
   * 末样本取「不晚于 nowMs 的最近一条」——全部样本都在未来时与「样本不足」同
   * 解（null）。
   *
   * @param samples 按 tMs 升序的采样序列（调用方维护，本函数只读不改）。
   * @param nowMs 当前时刻（毫秒）。
   * @param windowMs 窗口时长（毫秒），缺省 2.5s。
   */
    rate(samples: readonly TokenRateSample[], nowMs: number, windowMs: number = SLIDING_TOKEN_RATE_WINDOW_MS): number | null {
        // 末样本 = 不晚于 nowMs 的最近一条：时钟回拨/跳变留下的未来样本不参与
        // 窗口（全未来样本 → lastIndex < 1 → null，与「样本不足」同解）。
        let lastIndex = samples.length - 1;
        while (lastIndex >= 0 && samples[lastIndex]!.tMs > nowMs) {
            lastIndex -= 1;
        }
        if (lastIndex < 1) {
            return null;
        }
        // 窗口外样本淘汰：只保留窗口内（含边界）的可用段；候选样本仍须不晚于
        // nowMs（无序残留的未来样本到此为止，窗口内样本恒 ≤ nowMs）。
        const windowStartMs = nowMs - windowMs;
        let firstIndex = lastIndex;
        while (firstIndex > 0 && samples[firstIndex - 1]!.tMs >= windowStartMs && samples[firstIndex - 1]!.tMs <= nowMs) {
            firstIndex -= 1;
        }
        const first = samples[firstIndex]!;
        const last = samples[lastIndex]!;
        const elapsedMs = nowMs - first.tMs;
        if (elapsedMs <= 0) {
            return null;
        }
        const tokenDelta = Math.max(0, last.tokens - first.tokens);
        return (tokenDelta * 1_000) / elapsedMs;
    },

    /**
     * 建一个采样器（持有可变样本序列，组件级单例使用）。
     *
     * nm-style: keep-public — 工厂闭包持有 5 槽采样状态（样本序列 / 末 tokens / 末来源 / 末时刻 / 稳定末值），同刻去重、时钟回拨丢弃、窗口折叠三个时序不变量由闭包承载；唯一生产调用方是组件级单例装配点，13 处测试经工厂直钉时序语义，内联会把状态机搬进装配方。
     */
    createSampler(): TokenRateSampler {
        let samples: TokenRateSample[] = [];
        let lastTokens: number | null = null;
        let lastSource: string | null = null;
        /** 末样本时刻（同刻去重与时钟回拨判定用；reset 清回 −∞）。 */
        let lastSampleMs = Number.NEGATIVE_INFINITY;
        /**
     * 上一个稳定窗口的末值 = `freeze()` 的回落值（样本不足以成窗口时用）。
     * 写入点即校正点（source 翻转 / 窗口折叠）；reset 清空。
     */
        let lastSettledRate: number | null = null;
        return {
            sample(tokens, source, nowMs) {
                if (lastSource !== source) {
                    // 校正点（heuristic→usage 覆盖跳变）：先留翻转前末值，再清空重 seed。
                    lastSettledRate = tailRate(samples) ?? lastSettledRate;
                    samples = [{ tMs: nowMs, tokens }];
                    lastSampleMs = nowMs;
                    lastSource = source;
                } else if (lastTokens !== tokens) {
                    if (nowMs > lastSampleMs) {
                        if (nowMs - lastSampleMs >= SLIDING_TOKEN_RATE_WINDOW_MS) {
                            // 窗口折叠：与上个样本相隔 ≥ 窗口时长，旧样本再也不会进任何未来
                            // 窗口（多步 run 的 step 间静默即此形态）。先把当前窗口末值刷进
                            // 回落值，再清空重 seed——freeze() 才能给出最后一段稳定速率。
                            lastSettledRate = tailRate(samples) ?? lastSettledRate;
                            samples = [];
                        }
                        samples.push({ tMs: nowMs, tokens });
                        lastSampleMs = nowMs;
                        if (samples.length > MAX_RATE_SAMPLES) {
                            samples = samples.slice(-MAX_RATE_SAMPLES);
                        }
                    } else if (nowMs === lastSampleMs) {
                        // 同刻去重：同一毫秒内的多条 delta 只留最终累计值，不 push。
                        samples[samples.length - 1] = { tMs: nowMs, tokens };
                    }
                    // nowMs < lastSampleMs：时钟回拨，入口丢弃——不记样本，保序列升序。
                }
                lastTokens = tokens;
                return SlidingTokenRate.rate(samples, nowMs);
            },
            rateAt(nowMs) {
                return SlidingTokenRate.rate(samples, nowMs);
            },
            freeze() {
                return tailRate(samples) ?? lastSettledRate;
            },
            reset() {
                samples = [];
                lastTokens = null;
                lastSource = null;
                lastSampleMs = Number.NEGATIVE_INFINITY;
                lastSettledRate = null;
            },
        };
    },
} as const;
