/**
 * Agent run 生命周期判定服务（`@novel-master/core/service/agent`）：impl 逐字
 * 转调 component/agent/agent-run-lifecycle-helpers.ts 本体（layer-exports-plan
 * §4-17，B2 修订）——判定规则不进出口面，服务承载协议边界。
 *
 * @module service/agent/impl/agent-run-lifecycle.service
 */

import { RunLifecycle } from "@/internal/domain/component/agent/agent-run-lifecycle-helpers.js";
import type { AgentRunLifecycleService } from "../port/agent-run-lifecycle.port.js";

export const DefaultAgentRunLifecycleService: AgentRunLifecycleService = {
    shouldAccept: (activeRunId, runId) => RunLifecycle.shouldAccept(activeRunId, runId),
    shouldIgnoreStale: (uiRunning, activeRunId) => RunLifecycle.shouldIgnoreStale(uiRunning, activeRunId),
    shouldReload: (uiRunning) => RunLifecycle.shouldReload(uiRunning),
    shouldApply: (uiRunning, freezeCount, opts) => RunLifecycle.shouldApply(uiRunning, freezeCount, opts),
};
