/**
 * desktop renderer 的实时 token 估算器绑定（stream-metrics-native ②）。
 *
 * 增量估算 = 九桶特征 × 权重（`@shared/logic/token-estimate` 的 `estimateRaw`，
 * 与 core 同名同义的镜像件——X1 门禁禁止 renderer 直连 core）。权重由主进程
 * 随统计响应下发（`PromptChatTokenStatsResponse.rates`，模型累加器解出、
 * 没观测过时是 gpt 起点权重），本层不定权重；`js-tiktoken` 随旧编码表路线删除。
 *
 * `IncrementalTokenCounter`（尾窗增量计数，`@shared/logic/format` 再导出）不变：
 * 语义仍是「基线 + 增量、下限为零、usage 到达重锚」，只是 encode 换实现。
 *
 * @module renderer/hooks/stream-token-estimator
 */
import { IncrementalTokenCounter, type IncrementalTokenCounterInstance } from "@shared/logic/format";
import { estimateRaw, type TokenEstimateRates } from "@shared/logic/token-estimate";

/**
 * 建一条实时 token 估算器（尾窗增量计数）：encode 按九桶权重逐段估。
 * `estimateRaw` 是纯计算，不会失败、不返回 null——调用方（
 * `useAgentStreamMetrics`）不再有「估算器建不出来回退启发式」的分支。
 */
export function createDesktopStreamTokenEstimator(rates: TokenEstimateRates): IncrementalTokenCounterInstance {
    return IncrementalTokenCounter.create({ encode: (text) => estimateRaw(text, rates) });
}
