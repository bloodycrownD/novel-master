/**
 * 智能体域 run 服务实现：core `AgentTurnService.run` 的薄包装。turn 实例由 agentTurn
 * 登记行装配（lazySlice 懒载体——core 方法体读 deps.X 那一刻才查登记表拿当前代条目，
 * 不攥本代快照），本 impl 在 run 方法体读 deps.agentTurn（行缓存单实例源），构造期
 * 不攥任何行实例，只做 onRunFailed 日志增强，不再重复装配 turn 工厂。
 * 端口面见 `../port/agent-run.port.ts`。
 */
import {AppLog} from '@/lib/utils/app-log';
import type {AgentRunService as AgentRunServicePort, AgentRunServiceDeps} from '../port/agent-run.port';

const log = AppLog.create('agents.run');

export function createAgentRunService(deps: AgentRunServiceDeps): AgentRunServicePort {
    return {
        /** Appends a user message and runs the agent loop (streaming via event bus). */
        async run(scope, userContent, options) {
            return deps.agentTurn.run(scope, userContent, {
                ...options,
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
        },
    };
}
