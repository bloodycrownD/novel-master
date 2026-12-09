/**
 * 智能体域 run 服务端口：单方法 `run` 的接口面与随迁数据类型。
 * Mobile agent run adapter — thin wrapper over core `AgentTurnService.run`。
 * 实现住 `impl/agent-run.service.ts`（createAgentRunService(deps)）。
 */
import {type AgentTurnDeps, type AgentTurnScope} from '@novel-master/core/service/agent';
import {type AgentRunResult} from '@novel-master/core/model/agent';
import type {AppError, Result} from '@novel-master/core/common';
import type {ComposerDraftTokenRange, MessageAttachment, SendAnnotateDraft} from '@novel-master/core/model/chat';

export type AgentRunScope = AgentTurnScope;

/**
 * run 服务的依赖形状：照抄核心包 `AgentTurnDeps`（原 AgentTurnRuntimePort 的工厂化
 * 收口形态，成员一律端口、核心包接口或工厂签名）。行体的 lazySlice 懒载体按这里的
 * 键名查登记条目，撞名键显式映射 skills←coreSkills、mcp←coreMcp（spec §3.2 agentRun
 * 行；不改 core 端口键名，§16.2-7）。
 */
export type AgentRunServiceDeps = AgentTurnDeps;

export type AgentRunOptions = {
    readonly stream?: boolean;
    readonly allowResumeWithoutInput?: boolean;
    readonly attachments?: readonly MessageAttachment[];
    readonly annotateDrafts?: readonly SendAnnotateDraft[];
    /** D9：确认胶囊区间（已换算到 trim 后正文坐标；空/缺失退回全量扫描）。 */
    readonly excludedScanRanges?: readonly ComposerDraftTokenRange[];
    readonly onUserMessageAppended?: () => void | Promise<void>;
};

export interface AgentRunService {
    /** Appends a user message and runs the agent loop (streaming via event bus). */
    run(scope: AgentRunScope, userContent: string, options?: AgentRunOptions): Promise<Result<AgentRunResult, AppError>>;
}
