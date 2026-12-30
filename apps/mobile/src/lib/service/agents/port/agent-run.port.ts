/**
 * 智能体域 run 服务端口：单方法 `run` 的接口面与随迁数据类型。
 * Mobile agent run adapter — thin wrapper over core `AgentTurnService.run`。
 * 实现住 `impl/agent-run.service.ts`（`AgentRunService` 类，spec §5.5 改类）。
 */
import type {SessionScope} from '@novel-master/core/model/session';
import type {RunAgentTurnOptions} from '@novel-master/core/service/agent';
import {type AgentRunResult} from '@novel-master/core/model/agent';
import type {AppError, Result} from '@novel-master/core/common';


/** 发送选项：核心 `RunAgentTurnOptions` 里界面能给的六项；作用域、流式回调等由手机端适配层自己注入。 */
export type AgentRunOptions = Pick<RunAgentTurnOptions, "stream" | "allowResumeWithoutInput" | "attachments" | "annotateDrafts" | "excludedScanRanges" | "onUserMessageAppended">;

export interface AgentRunService {
    /** Appends a user message and runs the agent loop (streaming via event bus). */
    run(scope: SessionScope, userContent: string, options?: AgentRunOptions): Promise<Result<AgentRunResult, AppError>>;
}
