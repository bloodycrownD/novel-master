/**
 * 智能体域 run 服务端口：单方法 `run` 的接口面与随迁数据类型。
 * Mobile agent run adapter — thin wrapper over core `AgentTurnService.run`。
 * 实现住 `impl/agent-run.service.ts`（`AgentRunService` 类，spec §5.5 改类）。
 */
import {type AgentTurnScope, type AgentTurnService} from '@novel-master/core/service/agent';
import {type AgentRunResult} from '@novel-master/core/model/agent';
import type {AppError, Result} from '@novel-master/core/common';
import type {ComposerDraftTokenRange, MessageAttachment, SendAnnotateDraft} from '@novel-master/core/model/chat';

export type AgentRunScope = AgentTurnScope;

/**
 * run 服务的依赖形状：只收 agentTurn 行实例（turn 装配的真源行，行缓存单实例源）。
 * agentTurn 行体的 lazySlice 懒载体按 core `AgentTurnDeps` 的键名查登记条目，撞名键
 * 显式映射 skills←coreSkills、mcp←coreMcp（spec §3.2 agentTurn 行；不改 core 端口键名，
 * §16.2-7）；本行只做薄包装，不再重复装配 turn 工厂。
 */
export type AgentRunServiceDeps = {readonly agentTurn: AgentTurnService};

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
