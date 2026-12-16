/**
 * Default {@link MessageCheckpointManager} implementation.
 *
 * @module domain/manager/message-checkpoint/message-checkpoint
 */

import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repository/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { Result } from "@/api/common/errors/either.js";
import type { TxScope } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import { RollbackErrorGuards } from "@/internal/domain/component/message-checkpoint/rollback-error-guards.js";

/**
 * Scans session files and writes a checkpoint tree (files only, no empty dirs).
 *
 * 对象装配拍板②③：无依赖构造参数，事务入口经取值属性 repos（内部行）用的时候
 * 才取，类不存连接 / 仓储字段；事务回调内用回调传入的 tx 取件（内部行 checkpointCapture）。
 */
export class MessageCheckpointManager extends BaseManager {
    protected readonly row = "messageCheckpointManager";

    /**
   * capture 事务（扫描持锁 + 建点）在 {@link CheckpointCapture.captureInTransaction}。
   *
   * nm-style: keep-public — MessageCheckpointService 端口方法：run-agent-turn 发送编排与 agent-runner 经 Pick 窄切片各一处调用，方法体本身是 capture 事务边界。
   */
    async capture(sessionId: string, projectId: string, messageId: string): Promise<void> {
        const out = await this.transactional(async (self) => {
            const tx = self.container as unknown as TxScope;
            const captured = await self.container.get("checkpointCapture").captureInTransaction(tx, { sessionId, projectId, messageId });
            if (!captured.ok) {
                return Result.err(captured.error);
            }
            return Result.ok(undefined);
        });
        // nm-throw: keep — 端口方法承诺 void，事务失败沿 rejection 冒泡给调用链端点（原 DB 失败冒泡同款）：failed 在事务 Outcome 边界原样转回异常，错误码不变。
        if (!out.ok) throw out.error;
    }


    /**
   * {@link release} 的默认实现：经 repos 取 checkpoint 仓储删行。
   *
   * 单条 delete 不值得再裹一层事务——`deleteCheckpointsForMessages` 自己按
   * ≤900 变量分块发确定 SQL，没有中间态。幂等：消息没有 checkpoint 时 repo 层
   * 也不会抛错。
   */
    async release(sessionId: string, messageId: string): Promise<void> {
        await this.container.get("repos").get(SqliteMessageCheckpointRepository).deleteCheckpointsForMessages(sessionId, [messageId]);
    }

    isVfsDegradable(error: unknown): boolean {
        return RollbackErrorGuards.isVfsDegradable(error);
    }
}
