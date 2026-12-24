/**
 * 智能体 run 管理器（登记行 agentRunManager，行体 = new 本类）：逻辑逐字来自
 * lib/service/agents/impl/agent-run.service.ts 的 AgentRunService（同层依赖整改②：
 * 该服务被 sessionStreamUnitManager 行取用且自身有 onRunFailed 日志增强逻辑，
 * run 本体搬进管理器；原 agentRun 服务行保留并改成逐方法转调本类）。依赖经取值
 * 属性现取，构造期不攥任何实例。
 *
 * 本类在 React 树外，属取件口表「手机端非界面代码」可用 CoreServices 的范围：
 * core turn 服务经核心行 agentTurn 现取（行缓存单实例源，core 方法体读 deps.X
 * 那一刻才查登记表拿当前代条目，不攥本代快照）——同款先例见
 * session-stream-unit-manager 的 agentActivity 取值属性。
 *
 * @module lib/manager/agent-run.manager
 */
import {AppLog} from '@/lib/utils/app-log';
import {CoreServices} from '@novel-master/core/registry';
import type {AgentTurnService} from '@novel-master/core/service/agent';
import type { AgentRunOptions } from "@/lib/service/agents/port/agent-run.port";
import type { AgentTurnScope } from "@novel-master/core/service/agent";

const log = AppLog.create('agents.run');

export class AgentRunManager {
    // core turn 服务（核心行 agentTurn）：取值属性，run 调用时才查登记表。
    private get agentTurnCoreService(): AgentTurnService {
        return CoreServices.get('agentTurnService');
    }

    /** Appends a user message and runs the agent loop (streaming via event bus). */
    async run(scope: AgentTurnScope, userContent: string, options?: AgentRunOptions) {
        return this.agentTurnCoreService.run(scope, userContent, {
            ...options,
            // nm-style: keep-public — run 失败日志增强策略（__DEV__ 门 + 错误形状归一）是本管理器唯一的存在意义，定义点即唯一接线点（core agentTurn 按回调契约触发），内联无处可去。
            onRunFailed: ctx => {
                if (typeof __DEV__ !== 'undefined' && __DEV__) {
                    let err: {name: string; message: string; stack?: string; cause?: string};
                    if (ctx.error instanceof Error) {
                        err = {name: ctx.error.name, message: ctx.error.message, stack: ctx.error.stack, cause: String((ctx.error as Error & {cause?: unknown}).cause ?? '')};
                    } else {
                        err = {name: typeof ctx.error, message: String(ctx.error)};
                    }
                    log.error('agent run failed', {
                        stage: ctx.stage,
                        sessionId: ctx.scope.sessionId,
                        projectId: ctx.scope.projectId,
                        err,
                    });
                }
            },
        });
    }
}
