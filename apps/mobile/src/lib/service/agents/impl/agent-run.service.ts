/**
 * 智能体域 run 服务实现：core `AgentTurnService.run` 的薄包装。经
 * `AgentServiceFactory.createTurnService(deps)` 一次性装配（工厂体私有装配，deps 是
 * 行体 lazySlice 懒载体——core 方法体读 deps.X 那一刻才查登记表拿当前代条目，不攥
 * 本代快照）。端口面见 `../port/agent-run.port.ts`。
 */
import {AgentServiceFactory} from '@novel-master/core/factory';
import {AppLog} from '@/lib/utils/app-log';
import type {AgentRunService as AgentRunServicePort, AgentRunServiceDeps} from '../port/agent-run.port';

const log = AppLog.create('agents.run');

export function createAgentRunService(deps: AgentRunServiceDeps): AgentRunServicePort {
    const turnService = AgentServiceFactory.createTurnService(deps);
    return {
        /** Appends a user message and runs the agent loop (streaming via event bus). */
        async run(scope, userContent, options) {
            return turnService.run(scope, userContent, {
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
