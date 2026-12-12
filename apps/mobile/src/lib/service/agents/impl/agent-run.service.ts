/**
 * 智能体域 run 服务实现：core `AgentTurnService.run` 的薄包装。turn 实例由 agentTurn
 * 登记行装配（core 方法体读 deps.X 那一刻才查登记表拿当前代条目，不攥本代快照），
 * 本 impl 在 run 方法体经取值属性读 agentTurn（行缓存单实例源），构造期
 * 不攥任何行实例，只做 onRunFailed 日志增强，不再重复装配 turn 工厂。
 * 端口面见 `../port/agent-run.port.ts`。
 */
import {AppLog} from '@/lib/utils/app-log';
import {Services} from '@/lib/service/registry';
import type {AgentRunOptions, AgentRunScope} from '../port/agent-run.port';
import type {AgentRunService as AgentRunServicePort} from '../port/agent-run.port';

const log = AppLog.create('agents.run');

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+类形态）；内联会把 onRunFailed 日志增强搬进宿主 hook。
export class AgentRunService implements AgentRunServicePort {
    // core turn 服务（登记行 agentTurn）：取值属性，run 调用时才查登记表。
    private get agentTurn() {
        return Services.get('agentTurn');
    }

    /** Appends a user message and runs the agent loop (streaming via event bus). */
    async run(scope: AgentRunScope, userContent: string, options?: AgentRunOptions) {
        return this.agentTurn.run(scope, userContent, {
            ...options,
            // nm-style: keep-public — run 失败日志增强策略（__DEV__ 门 + 错误形状归一）是本服务唯一的存在意义，定义点即唯一接线点（core agentTurn 按回调契约触发），内联无处可去。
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
