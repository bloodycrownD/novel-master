/**
 * 智能体域 run 服务实现：同层依赖整改②后是 AgentRunManager（登记行
 * agentRunManager，run 本体与 onRunFailed 日志增强在该管理器）的逐方法转调壳。
 * 本类保留服务行（agentRun）供既有取用通道，turn 实例由管理器经核心行 agentTurn
 * 现取（core 方法体读 deps.X 那一刻才查登记表拿当前代条目，不攥本代快照），
 * 行为与返回值逐字不变。端口面见 `../port/agent-run.port.ts`。
 */
import {Container} from '@/lib/container';
import type { AgentRunOptions } from "../port/agent-run.port";
import type { AgentTurnScope } from "@novel-master/core/service/agent";
import type {AgentRunService as AgentRunServicePort} from '../port/agent-run.port';

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+类形态）；逻辑本体住 agentRunManager（onRunFailed 日志增强），本类是登记行 agentRun 的转调壳。
export class AgentRunService implements AgentRunServicePort {
    // 智能体 run 管理器（登记行 agentRunManager，run 本体单源）：取值属性，run 调用时才查登记表。
    private get agentRunManager() {
        return Container.get('agentRunManager');
    }

    /** Appends a user message and runs the agent loop (streaming via event bus). */
    async run(scope: AgentTurnScope, userContent: string, options?: AgentRunOptions) {
        return this.agentRunManager.run(scope, userContent, options);
    }
}
