import type { StreamTokenSource } from "@/api/model/session-run-state/session-run-state.js";

/**
 * 采样器（组件渲染节拍驱动的序列维护，双端共用）：
 * - `tokens` 变化才记样本（暂停期不记——分母随 nowMs 增长即衰减趋零）；
 * - 同一毫秒内的多条样本**就地替换**（只留最终累计值），不新增样本——否则
 *   窗口首=末同刻，整批增量 ÷ 几毫秒 → 瞬时可读速率爆表；
 * - 时钟回拨（nowMs 早于末样本）的样本**入口丢弃**，序列恒按 tMs 升序；
 *   累计值不丢——时钟恢复后第一个样本会带上这段增量；
 * - **校正点重 seed** 覆盖两种情形：
 *   1) `source` 翻转（heuristic→usage）：累计值尺度跳变，序列清空重 seed，
 *      防一次巨大差分污染速率；翻转前序列的末值留作
 *      {@link TokenRateSampler.freeze} 的回落值（openai 这类「真值只在收尾
 *      到达」的链路，翻转后往往再没有第二个样本）；
 *   2) **窗口折叠后的首个新样本**：与上一个样本相隔 ≥ 窗口时长时，旧样本
 *      再也不会进任何未来窗口（`窗口起点 > 旧样本时刻`），等价于已折叠；
 *      此时先把当前窗口末值刷进回落值再清空重 seed——多步 run 跨 step
 *      静默后，`freeze()` 因此能给出「最后一段稳定输出的速率」，而不是
 *      null 或第一步的陈速率。
 *      不采用「每次 usage 事件都清窗」的更激进口径：gemini 每个候选块都
 *      emit 一条 usage（累计值变化才发），逐条清窗会把实时速率反复清成
 *      null（速率段闪没），是回归。
 * - 新 run / 数据源切换由调用方 `reset()`。
 */
export interface TokenRateSampler {
    /** 采样当前累计值并返回窗口速率（token/秒）；样本不足返回 null。 */
    sample(tokens: number, source: StreamTokenSource, nowMs: number): number | null;
    /**
   * 只读当前窗口速率（不记样本、不改序列）——供渲染节拍读取：暂停期随
   * nowMs 增长自然衰减，恢复输出后随新样本回升。
   */
    rateAt(nowMs: number): number | null;
    /**
   * 末值快照（run 收尾冻结用）：窗口以**最后一个样本时刻**收尾，不受调用
   * 时刻影响——输出停下后读它仍是「最后一段在稳定输出时的速度」，而不是
   * 被停顿拖低的值。样本不足以成窗口时回落到上一个稳定窗口的末值（校正点
   * 重 seed 前的末值，含 source 翻转与窗口折叠两种校正点）。
   */
    freeze(): number | null;
    /** 重 seed（新 run / 切会话 / 冻结态退出）。 */
    reset(): void;
}
