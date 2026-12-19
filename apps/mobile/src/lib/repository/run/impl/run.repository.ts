/**
 * runRepository 仓储实现（同层依赖整改：原「经手机端 agentTurn 行转手取核心服务」落成
 * 真仓储类，行名不变）：core AgentTurnService 实例经取值属性现取（核心行
 * agentTurn，与原行体取件链同源），逐成员一行转调，仓储不持单例。
 *
 * @module lib/repository/run/impl/run.repository
 */
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import type {AgentTurnService} from '@novel-master/core/service/agent';
import type {RunRepositoryPort} from '../port/run.port';

/** runRepository 行的仓储类：依赖经取值属性现取（核心行 agentTurn）。 */
export class RunRepository implements RunRepository {
    /** core run 单元服务（核心行 agentTurn：受理/写通/水合/收尾 + isRunActive/abortRun/run）。 */
    private get agentTurnCoreService(): CoreRows['agentTurnService'] {
        return CoreServices.get('agentTurnService');
    }

    /** Append 一条 user 消息（可选）并跑 agent loop（失败沿 Result.err 交回）。（契约类型不进公开出口，签名经索引透传。） */
    run(...args: Parameters<AgentTurnService['run']>): ReturnType<AgentTurnService['run']> {
        return this.agentTurnCoreService.run(...args);
    }

    /** 该 sessionId 当前是否注册了 in-flight run controller（R14）。 */
    isRunActive(sessionId: string): boolean {
        return this.agentTurnCoreService.isRunActive(sessionId);
    }

    /** 中断指定 sessionId 的当前 run（未注册静默 no-op，R14）。（契约类型经索引透传。） */
    abortRun(...args: Parameters<AgentTurnService['abortRun']>): ReturnType<AgentTurnService['abortRun']> {
        return this.agentTurnCoreService.abortRun(...args);
    }

    /** 受理门禁（R14 双判据）：状态机 starting|running 在途或 registry 已注册即拒绝。 */
    canAcceptRun(sessionId: string): boolean {
        return this.agentTurnCoreService.canAcceptRun(sessionId);
    }

    /** 受理：状态机登记 starting 并写 starting 行（runId 空串占位，R14）。（契约类型经索引透传。） */
    acceptRun(...args: Parameters<AgentTurnService['acceptRun']>): ReturnType<AgentTurnService['acceptRun']> {
        return this.agentTurnCoreService.acceptRun(...args);
    }

    /** 状态机登记是否 starting|running（端上单元活跃判据的核心对应）。 */
    isRunStateActive(sessionId: string): boolean {
        return this.agentTurnCoreService.isRunStateActive(sessionId);
    }

    /** RUN_STARTED 到达：状态机迁 running、按需挂写通 coalescer。 */
    markRunStarted(sessionId: string): void {
        this.agentTurnCoreService.markRunStarted(sessionId);
    }

    /** 按需挂写通 coalescer（幂等）。 */
    beginRunWriteThrough(sessionId: string): void {
        this.agentTurnCoreService.beginRunWriteThrough(sessionId);
    }

    /** 一次性覆盖写 `session_run_state` 行（fire-and-forget，失败吞错留日志）。（契约类型经索引透传。） */
    recordRunState(...args: Parameters<AgentTurnService['recordRunState']>): ReturnType<AgentTurnService['recordRunState']> {
        return this.agentTurnCoreService.recordRunState(...args);
    }

    /** 把当前行快照 append 进该会话的写通 coalescer（250ms 合并；无 coalescer no-op）。（契约类型经索引透传。） */
    writeThroughRunState(...args: Parameters<AgentTurnService['writeThroughRunState']>): ReturnType<AgentTurnService['writeThroughRunState']> {
        return this.agentTurnCoreService.writeThroughRunState(...args);
    }

    /** step 边界立即刷写通（落盘行反映 step 边界状态）。 */
    flushRunState(sessionId: string): void {
        this.agentTurnCoreService.flushRunState(sessionId);
    }

    /** 收尾写 settled 行：丢弃在途 pending（不 flush）+ settle 落库 + 状态机登记 settled。（契约类型经索引透传。） */
    settleRunState(...args: Parameters<AgentTurnService['settleRunState']>): ReturnType<AgentTurnService['settleRunState']> {
        return this.agentTurnCoreService.settleRunState(...args);
    }

    /** 遗忘会话：在途写通 coalescer 尽力 flush + dispose、状态机出表（会话删除链路）。 */
    forgetRunState(sessionId: string): void {
        this.agentTurnCoreService.forgetRunState(sessionId);
    }

    /** 重启水合：扫 starting/running 行（中断现场）与 settled 行（「上次生成」+ KKV 冻结末值速率）。（契约类型经索引透传。） */
    hydrateRunStates(...args: Parameters<AgentTurnService['hydrateRunStates']>): ReturnType<AgentTurnService['hydrateRunStates']> {
        return this.agentTurnCoreService.hydrateRunStates(...args);
    }

    /** 冻结末值速率落库 / 清残留（展示派生值——写失败只丢速率段，吞错留日志）。（契约类型经索引透传。） */
    writeSessionFinalRate(...args: Parameters<AgentTurnService['writeSessionFinalRate']>): ReturnType<AgentTurnService['writeSessionFinalRate']> {
        return this.agentTurnCoreService.writeSessionFinalRate(...args);
    }
}
