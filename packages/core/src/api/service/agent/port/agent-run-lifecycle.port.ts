/**
 * Agent run 生命周期判定端口（`@novel-master/core/service/agent`）：desktop
 * useAgentRunLifecycle 消费面（layer-exports-plan §4-17，B2 修订）。判定本体
 * 在 component/agent/agent-run-lifecycle-helpers.ts，impl 逐字转调；哨兵常量
 * PENDING_RUN_ID 走 `@novel-master/core/model/agent`。
 *
 * @module service/agent/port/agent-run-lifecycle
 */

import type { ShouldApplyTranscriptReloadOptions } from "@/internal/domain/component/agent/agent-run-lifecycle-helpers.js";

export type { ShouldApplyTranscriptReloadOptions };

/** Agent run 生命周期谓词族（与零件本体同签名；布尔结果逐位不变）。 */
export type AgentRunLifecycleService = {
    /** 是否接受带 runId 的 stream/bus 事件。 */
    shouldAccept: (activeRunId: string | null, runId: string | null | undefined) => boolean;
    /** abort 后迟到 RUN_STARTED 是否应被忽略。 */
    shouldIgnoreStale: (uiRunning: boolean, activeRunId: string | null) => boolean;
    /** STEP/FINISHED 是否允许触发增列表的 transcript reload。 */
    shouldReload: (uiRunning: boolean) => boolean;
    /** STEP/FINISHED/FAILED 是否允许增列表 reload（uiRunning + freeze 双保险；abort retain 一次例外）。 */
    shouldApply: (uiRunning: boolean, freezeCount: number | null, opts?: ShouldApplyTranscriptReloadOptions) => boolean;
};
