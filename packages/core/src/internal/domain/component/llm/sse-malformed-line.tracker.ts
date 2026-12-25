/**
 * 畸形流数据行的追踪：计数与调试告警。
 *
 * @module domain/component/llm/sse-malformed-line.tracker
 */

import { LogFactory } from "@/api/common/log/log-factory.js";

const log = LogFactory.create("llm.sse-parse");

/** 各 SSE parser 共享的诊断字段。 */
export interface SseParseDiagnostics {
    malformedLineCount: number;
}

export const SseMalformedLineTracker = {
    /**
     * 记录一条无法 JSON 解析的 SSE data 行。
     * 调试告警只看环境变量：`NM_DEBUG_LLM_SSE=1` 或 `NM_DEBUG_LLM_FETCH=1`（与 transport 调试一致）时输出。
     */
    recordMalformedLine(diag: SseParseDiagnostics, payload: string): void {
        diag.malformedLineCount += 1;
        if (process.env.NM_DEBUG_LLM_SSE === "1" || process.env.NM_DEBUG_LLM_FETCH === "1") {
            // 畸形行是响应正文：用正文键交给脱敏层压成 {chars, hash}，不落原文。
            log.warn("malformed JSON line", { body: payload });
        }
    },
} as const;
