/**
 * Default {@link DefaultMessageCheckpointService} implementation.
 *
 * @module domain/manager/message-checkpoint/message-checkpoint
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import type { AbortScope } from "@/api/common/cancel/abort-scope.js";
import { RollbackErrorGuards } from "@/internal/domain/component/message-checkpoint/rollback-error-guards.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";
import { Completed } from "@/api/common/errors/outcome.js";

/**
 * Scans session files and writes a checkpoint tree (files only, no empty dirs).
 *
 * 对象装配拍板②③：无依赖构造参数，事务入口经取值属性 repos（内部行）用的时候
 * 才取，类不存连接 / 仓储字段；事务回调内用回调传入的 tx 取件（内部行 checkpointCapture）。
 */
export class DefaultMessageCheckpointService {
    private get repos() { return CoreContainer.get("repos"); }

    /** capture 事务操作（内部行 checkpointCapture，原 CheckpointCapture 对象字面量补成类）。 */
    private get checkpointCapture() { return CoreContainer.get("checkpointCapture"); }

    /**
   * capture 事务（扫描持锁 + 建点）在 {@link CheckpointCapture.captureInTransaction}。
   *
   * nm-style: keep-public — MessageCheckpointService 端口方法：run-agent-turn 发送编排与 agent-runner 经 Pick 窄切片各一处调用，方法体本身是 capture 事务边界。
   */
    async capture(sessionId: string, projectId: string, messageId: string): Promise<void> {
        const out = await Transactional.execute(async (tx) => {
            await this.checkpointCapture.captureInTransaction(tx, { sessionId, projectId, messageId });
            return new Completed(undefined);
        });
        // nm-throw: keep — 端口方法承诺 void，事务失败沿 rejection 冒泡给调用链端点（原 DB 失败冒泡同款）：failed 在事务 Outcome 边界原样转回异常，错误码不变。
        if (out.kind === "failed") throw out.error;
    }

    /**
   * backfill 三段式（段 0 短路判定 + 段 1 定位空窗 + 段 2 短事务补写）在
   * {@link BackfillRunner.run}。
   *
   * nm-style: keep-public — MessageCheckpointService 端口方法；run-agent-turn 发送编排单点消费。
   */
    async backfillMissingBaselines(sessionId: string, projectId: string, scope?: AbortScope): Promise<void> {
        await CoreContainer.get("backfillRunner").run({ sessionId, projectId, scope });
    }

    /**
   * {@link release} 的默认实现：经 repos 取 checkpoint 仓储删行。
   *
   * 单条 delete 不值得再裹一层事务——`deleteCheckpointsForMessages` 自己按
   * ≤900 变量分块发确定 SQL，没有中间态。幂等：消息没有 checkpoint 时 repo 层
   * 也不会抛错。
   */
    async release(sessionId: string, messageId: string): Promise<void> {
        await this.repos.get(SqliteMessageCheckpointRepository).deleteCheckpointsForMessages(sessionId, [messageId]);
    }

    isRevisionBackfillRequired(error: unknown): boolean {
        return RollbackErrorGuards.isRevisionBackfillRequired(error);
    }

    readRevisionBackfillMissingPaths(error: unknown): readonly string[] {
        return RollbackErrorGuards.readRevisionBackfillMissingPaths(error);
    }

    isVfsDegradable(error: unknown): boolean {
        return RollbackErrorGuards.isVfsDegradable(error);
    }
}
