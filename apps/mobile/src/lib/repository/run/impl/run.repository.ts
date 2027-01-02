/**
 * runRepository 仓储实现：core AgentTurnService 实例经取值属性现取（核心行
 * agentTurn），只转发在途请求的发起 / 取消 / 查询三项，其余运行状态读写已收进
 * 核心回合管理器与会话仓储，仓储不持单例。
 *
 * @module lib/repository/run/impl/run.repository
 */
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import type {AgentTurnService} from '@novel-master/core/service/agent';

/** runRepository 行的仓储类：依赖经取值属性现取（核心行 agentTurn）。 */
export class RunRepository implements AgentTurnService {
    /** core run 服务（核心行 agentTurn：submitRun / queryRun / cancelRun）。 */
    private get agentTurnCoreService(): CoreRows['agentTurnService'] {
        return CoreServices.get('agentTurnService');
    }

    /** Append 一条 user 消息（可选）并跑 agent loop（失败沿 Result.err 交回）。 */
    submitRun(...args: Parameters<AgentTurnService['submitRun']>): ReturnType<AgentTurnService['submitRun']> {
        return this.agentTurnCoreService.submitRun(...args);
    }

    /** 该 sessionId 登记着的在途运行，没有就交回 null。 */
    queryRun(sessionId: string): ReturnType<AgentTurnService['queryRun']> {
        return this.agentTurnCoreService.queryRun(sessionId);
    }

    /** 中断指定 sessionId 的当前 run（未登记静默 no-op）。 */
    cancelRun(...args: Parameters<AgentTurnService['cancelRun']>): ReturnType<AgentTurnService['cancelRun']> {
        return this.agentTurnCoreService.cancelRun(...args);
    }
}
