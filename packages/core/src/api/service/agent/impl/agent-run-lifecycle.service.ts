/**
 * Agent run 生命周期判定服务（`@novel-master/core/service/agent`）：impl 逐字
 * 转调 component/agent/agent-run-lifecycle-helpers.ts 本体（layer-exports-plan
 * §4-17，B2 修订）——判定规则不进出口面，服务承载协议边界。
 *
 * §5.1 服务形态：对象字面量改真服务类，单例导出名不变（renderer 经
 * shared/logic/agent 的 re-export 消费，调用形状零改动）。
 *
 * @module service/agent/impl/agent-run-lifecycle.service
 */

import { RunLifecycle } from "@/internal/domain/component/agent/agent-run-lifecycle-helpers.js";
import type { AgentRunLifecycleService, ShouldApplyTranscriptReloadOptions } from "../port/agent-run-lifecycle.port.js";

/** Agent run 生命周期判定服务实现：四个判定成员逐字转调零件。 */
export class DefaultAgentRunLifecycleServiceImpl implements AgentRunLifecycleService {
    shouldAccept(activeRunId: string | null, runId: string | null | undefined): boolean {
        return RunLifecycle.shouldAccept(activeRunId, runId);
    }
    shouldIgnoreStale(uiRunning: boolean, activeRunId: string | null): boolean {
        return RunLifecycle.shouldIgnoreStale(uiRunning, activeRunId);
    }
    shouldReload(uiRunning: boolean): boolean {
        return RunLifecycle.shouldReload(uiRunning);
    }
    shouldApply(uiRunning: boolean, freezeCount: number | null, opts?: ShouldApplyTranscriptReloadOptions): boolean {
        return RunLifecycle.shouldApply(uiRunning, freezeCount, opts);
    }
}

/** Agent run 生命周期判定服务单例（导出名不变，两端消费形状零改动）。 */
export const DefaultAgentRunLifecycleService: AgentRunLifecycleService = new DefaultAgentRunLifecycleServiceImpl();
