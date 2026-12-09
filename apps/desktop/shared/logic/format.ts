/**
 * Desktop renderer 对 `@novel-master/core/model/chat`（公式段）的具名薄再导出，
 * 另转出 `@novel-master/core/factory` 的 createPromptUsage（tokenizer 计量服务
 * 装配入口：速率滑窗采样器 / 增量计数器经其方法构造，renderer 零 core 直连）。
 * 禁止 `export *`。
 *
 * `StreamMetricsLine.formatElapsed`（秒数文案）取 core 唯一实现——desktop hook
 * 不再保留本地副本（C-2：两端 hook 无本地 elapsed 实现）。
 *
 * core 的 `StreamMetricsLine.build` 已返回 parts（prefix/elapsed/body，G3.6）：
 * 本层补 `formatStreamMetricsLineText` 把 parts 翻译拼成整行 string，双端
 * hook 消费。
 */

import { StreamMetricsLine, type StreamMetricsLineInput, type StreamMetricsLineParts } from "@novel-master/core/model/chat";
import { coreT } from "./core-i18n.js";

export { StreamMetricsLine, type TokenRateSampler, type StreamMetricsLineInput, type StreamMetricsLineParts, StreamTokenAnchor } from "@novel-master/core/model/chat";
export { createPromptUsage } from "@novel-master/core/factory";
export { IncrementalTokenCounter, SlidingTokenRate } from "@novel-master/core/common";
export type { IncrementalTokenCounter as IncrementalTokenCounterInstance } from "@novel-master/core/model/tokenizer";
export { type StreamTokenSource } from "@novel-master/core/model/session-run-state";

/** metrics 条整行：`{prefix} · {elapsed} · {body}`（descriptor 经 coreT 翻译）。 */
// nm-style: keep-public — desktop shared/logic 是 renderer 唯一的 core-descriptor→string 翻译边界（apps/desktop/renderer 零 `@novel-master/core` import）；唯一调用方 renderer hook 经本层拿整行 string，内联会把它拉回直连 core + translator。
export function formatStreamMetricsLineText(metrics: StreamMetricsLineInput): string {
    const parts: StreamMetricsLineParts = StreamMetricsLine.build(metrics);
    return `${coreT(parts.prefix)} · ${parts.elapsed} · ${coreT(parts.body)}`;
}

