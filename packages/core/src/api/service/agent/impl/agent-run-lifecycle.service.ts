/**
 * Agent run 生命周期判定服务（`@novel-master/core/service/agent`）：impl 逐字
 * 转调 component/agent/agent-run-lifecycle.policy.ts 本体（layer-exports-plan
 * §4-17，B2 修订）——判定规则不进出口面，服务承载协议边界。
 *
 * 对象装配：出口单例 DefaultAgentRunLifecycleService 删除，实例改经登记表
 * 公开行 runLifecycle 取（常驻行，判定无状态，行为与原进程级单例一致）。
 *
 * @module service/agent/impl/agent-run-lifecycle.service
 */

import { AgentRunLifecyclePolicy } from "@/internal/domain/component/agent/agent-run-lifecycle.policy.js";
import type { AgentRunLifecycleService, ShouldApplyTranscriptReloadOptions } from "../port/agent-run-lifecycle.port.js";

/** Agent run 生命周期判定服务实现：四个判定成员逐字转调零件。 */
export class DefaultAgentRunLifecycleServiceImpl implements AgentRunLifecycleService {
    shouldAccept(activeRunId: string | null, runId: string | null | undefined): boolean {
        return AgentRunLifecyclePolicy.shouldAccept(activeRunId, runId);
    }
    shouldIgnoreStale(uiRunning: boolean, activeRunId: string | null): boolean {
        return AgentRunLifecyclePolicy.shouldIgnoreStale(uiRunning, activeRunId);
    }
    shouldReload(uiRunning: boolean): boolean {
        return AgentRunLifecyclePolicy.shouldReload(uiRunning);
    }
    shouldApply(uiRunning: boolean, freezeCount: number | null, opts?: ShouldApplyTranscriptReloadOptions): boolean {
        return AgentRunLifecyclePolicy.shouldApply(uiRunning, freezeCount, opts);
    }
}
