// 来源：internal/domain/repository/llm/sse-parse-errors.ts 逐字搬迁（driver-system 整改）。
/**
 * 畸形 SSE 行诊断（计数、调试告警、finish 断言）。
 *
 * @module domain/repo/llm/sse-parse-errors
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { LlmTokenUsage } from "@/api/model/llm/index.js";
import type { ContentBlock } from "@/api/model/chat/content-block.js";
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
};

export const SseParseErrors = {
    /**
   * 是否输出畸形 SSE 行的调试告警。
   * 仅读取环境变量：优先 `NM_DEBUG_LLM_SSE=1`，回退 `NM_DEBUG_LLM_FETCH=1`（与 transport 调试一致）。
   *
   * nm-style: keep-public — 调试开关判据（双环境变量别名与回退顺序，与 transport 的 NM_DEBUG_LLM_FETCH 同键）由本方法承载；唯一生产调用方同对象 recordMalformedLine 单点消费，测试直钉开关语义。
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
     * nm-style: keep-public — 畸形行诊断口径（计数进 finish 断言 + 调试下经 body 键交给脱敏层压成 {chars, hash}、不落原文）由本方法承载；SSE parser 收尾链单点消费。
     */
    recordMalformedLine(diag: SseParseDiagnostics, payload: string): void {
        diag.malformedLineCount += 1;
        if (SseParseErrors.isDebugEnabled()) {
            // 畸形行是响应正文：用正文键交给脱敏层压成 {chars, hash}，不落原文。
            log.warn("malformed JSON line", { body: payload });
        }
    },

    /** 零内容块且存在畸形行时报 PROVIDER_MALFORMED_SSE（失败走返回值通道；名字保留自 throw 时代，调用方按 `Result` 拆包）。 */
    assertSucceededOrThrow(diag: SseParseDiagnostics, blocks: readonly unknown[], protocol: LlmProtocolKind): Result<void, AppError> {
        if (blocks.length === 0 && diag.malformedLineCount > 0) {
            return Result.err(new AppError("PROVIDER_MALFORMED_SSE", { detail: `${protocol}: stream ended with no content after ${diag.malformedLineCount} malformed SSE line(s)` }));
        }
        return Result.ok(undefined);
    },
} as const;
