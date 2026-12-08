/**
 * 请求侧 wire 默认值：Anthropic 未指定 `max_tokens` 时的 body 默认。
 *
 * ⚠️ 必须与 `ANTHROPIC_SAMPLING_DEFAULTS.max_tokens`（UI 采样默认值）**同源**：
 * 旧形态这里硬写 4096、那边写 16000，两个常量各写一份又互相不知道，
 * 再叠加 budget 钳制公式用 `max - 1`，三档 thinkingLevel 全部被钳成同一个值、
 * 可见正文只剩 1 token。
 *
 * @module domain/model/provider/resolve-thinking-wire
 */

import { ANTHROPIC_SAMPLING_DEFAULTS } from "@/api/model/provider/protocol-sampling-defaults.js";

export const ANTHROPIC_BODY_DEFAULT_MAX_TOKENS = ANTHROPIC_SAMPLING_DEFAULTS.max_tokens;
