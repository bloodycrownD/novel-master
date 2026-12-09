/**
 * Default {@link DefaultMessageCheckpointService} implementation.
 *
 * @module domain/manager/message-checkpoint/message-checkpoint
 */

import { CheckpointCapture } from "@/internal/domain/manager/message-checkpoint/checkpoint-capture.manager.js";
import { createBackfillRunnerOps, type BackfillRunnerOps } from "@/internal/domain/manager/message-checkpoint/backfill-runner.manager.js";
import { createCheckpointRepoDeps } from "@/internal/domain/manager/message-checkpoint/checkpoint-repo-deps.manager.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { AbortScope } from "@/api/model/abort/abort-scope.js";
import { RollbackErrorGuards } from "@/internal/domain/component/message-checkpoint/rollback-error-guards.js";

/** Dependencies for {@link DefaultMessageCheckpointService}. */
interface MessageCheckpointServiceDeps {
    readonly conn: TdbcConnection;
}

/**
 * Scans session files and writes a checkpoint tree (files only, no empty dirs).
 */
export class DefaultMessageCheckpointService {
    private readonly backfillOps: BackfillRunnerOps;

    constructor(private readonly deps: MessageCheckpointServiceDeps) {
        this.backfillOps = createBackfillRunnerOps(deps);
    }

    /**
   * capture 事务（扫描持锁 + 建点）在 {@link CheckpointCapture.captureInTransaction}。
   *
   * nm-style: keep-public — MessageCheckpointService 端口方法：run-agent-turn 发送编排与 agent-runner 经 Pick 窄切片各一处调用，方法体本身是 capture 事务边界。
   */
    async capture(sessionId: string, projectId: string, messageId: string): Promise<void> {
        await this.deps.conn.transaction(async (tx) => {
            await CheckpointCapture.captureInTransaction(tx, { sessionId, projectId, messageId });
        });
    }

    /**
   * backfill 三段式（段 0 短路判定 + 段 1 定位空窗 + 段 2 短事务补写）在
   * {@link BackfillRunnerOps.run}。
   *
   * nm-style: keep-public — MessageCheckpointService 端口方法；run-agent-turn 发送编排单点消费。
   */
    async backfillMissingBaselines(sessionId: string, projectId: string, scope?: AbortScope): Promise<void> {
        await this.backfillOps.run({ sessionId, projectId, scope });
    }

    /**
   * {@link release} 的默认实现：直接用连接构造 repo 删行。
   *
   * 单条 delete 不值得再裹一层事务——`deleteCheckpointsForMessages` 自己按
   * ≤900 变量分块发确定 SQL，没有中间态。幂等：消息没有 checkpoint 时 repo 层
   * 也不会抛错。
   */
    async release(sessionId: string, messageId: string): Promise<void> {
        const { checkpointRepo } = createCheckpointRepoDeps(this.deps.conn);
        await checkpointRepo.deleteCheckpointsForMessages(sessionId, [messageId]);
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
