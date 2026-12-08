/**
 * 智能体域 run 服务实现：core `AgentTurnService.run` 的薄包装（模块级单例，
 * turnService 在模块加载时创建）。端口面见 `../port/agent-run.port.ts`。
 */
import {AgentServiceFactory} from '@novel-master/core/factory';
import {AppLog} from '@/lib/utils/app-log';
import type {AgentRunService as AgentRunServicePort} from '../port/agent-run.port';

const turnService = AgentServiceFactory.createTurnService();
const log = AppLog.create('agents.run');

// nm-style: keep-public — service 是页面的唯一出口（接口+工厂形态）；调用方按端口名直取本单例
export const AgentRunService: AgentRunServicePort = {
    /** Appends a user message and runs the agent loop (streaming via event bus). */
    async run(runtime, scope, userContent, options) {
        return turnService.run(runtime, scope, userContent, {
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
