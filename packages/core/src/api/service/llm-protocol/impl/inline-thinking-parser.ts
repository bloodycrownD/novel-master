// 来源：internal/domain/repository/llm/inline-thinking-parser.ts 逐字搬迁（driver-system 整改）。
/**
 * 流式正文 delta 直通辅助。
 *
 * 思考内容仅来自结构化协议字段（OpenAI `reasoning_content`、Gemini `thought: true`），
 * 不对 `content` / 非 thought 正文做内嵌标签挖掘或清洗。
 *
 * @module domain/repo/llm/inline-thinking-parser
 */

import type { LlmStreamEvent } from "@/api/model/llm/index.js";

export const InlineThinkingParser = {
    /**
   * 将正文 delta 原样写入累加器并发出 `CHAT:TEXT_DELTA`。
   * 不做 per-chunk 内嵌 thinking 拆分。
   */
    emitDirectTextDelta(state: { textParts: string[] }, text: string, onStream?: (event: LlmStreamEvent) => void): void {
        if (text === "") {
            return;
        }
        state.textParts.push(text);
        onStream?.({ type: "CHAT:TEXT_DELTA", text });
    },
} as const;
