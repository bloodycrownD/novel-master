/**
 * 畸形流数据行的追踪：计数、调试告警、收尾时检查「有没有拿到内容」。
 *
 * @module domain/component/llm/sse-malformed-line.tracker
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { LlmTokenUsage } from "@/api/model/llm/index.js";
import type { ContentBlock } from "@/api/model/message/content-block.js";
import type { MessageExtra } from "@/api/model/message/message-extra.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import type { DegradedToolCall, LlmProtocolKind } from "@/api/model/llm/index.js";

const log = LogFactory.create("llm.sse-parse");

/** 各 SSE parser 共享的诊断字段。 */
export interface SseParseDiagnostics {
    malformedLineCount: number;
}

/** 各 SSE parser finish 函数共享的收尾结果形状。 */
export type SseFinishResult = {
    blocks: ContentBlock[];
    usage: LlmTokenUsage | undefined;
    degradedToolCalls: DegradedToolCall[];
    extra?: MessageExtra;
};

export const SseMalformedLineTracker = {
    /**
   * 是否输出畸形 SSE 行的调试告警。
   * 仅读取环境变量：优先 `NM_DEBUG_LLM_SSE=1`，回退 `NM_DEBUG_LLM_FETCH=1`（与 transport 调试一致）。
   *
   */
    isDebugEnabled(): boolean {
        if (process.env.NM_DEBUG_LLM_SSE === "1") {
            return true;
        }
        if (process.env.NM_DEBUG_LLM_FETCH === "1") {
            return true;
        }
        return false;
    },

    /**
     * 记录一条无法 JSON 解析的 SSE data 行。
     */
    recordMalformedLine(diag: SseParseDiagnostics, payload: string): void {
        diag.malformedLineCount += 1;
        if (SseMalformedLineTracker.isDebugEnabled()) {
            // 畸形行是响应正文：用正文键交给脱敏层压成 {chars, hash}，不落原文。
            log.warn("malformed JSON line", { body: payload });
        }
    },

    /** 零内容块且存在畸形行时返回 PROVIDER_MALFORMED_SSE 的失败，否则返回成功（调用方按 `Result` 拆包）。 */
    checkResult(diag: SseParseDiagnostics, blocks: readonly unknown[], protocol: LlmProtocolKind): Result<void, AppError> {
        if (blocks.length === 0 && diag.malformedLineCount > 0) {
            return Result.err(new AppError("PROVIDER_MALFORMED_SSE", { detail: `${protocol}: stream ended with no content after ${diag.malformedLineCount} malformed SSE line(s)` }));
        }
        return Result.ok(undefined);
    },
} as const;
