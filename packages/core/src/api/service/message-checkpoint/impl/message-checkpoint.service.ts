/**
 * Default {@link MessageCheckpointService} implementation.
 *
 * @module api/service/message-checkpoint/impl/message-checkpoint.service
 */

import { CheckpointCapture } from "@/internal/domain/manager/message-checkpoint/checkpoint-capture.manager.js";
import { BackfillRunner } from "@/internal/domain/manager/message-checkpoint/backfill-runner.manager.js";
import { MessageCheckpointFactory } from "@/internal/bootstrap/message-checkpoint/message-checkpoint-factory.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { AbortScope } from "@/internal/domain/component/abort/abort-scope.js";
import type { MessageCheckpointService } from "../port.js";

/** Dependencies for {@link DefaultMessageCheckpointService}. */
interface MessageCheckpointServiceDeps {
    readonly conn: TdbcConnection;
}

/**
 * Scans session files and writes a checkpoint tree (files only, no empty dirs).
 */
export class DefaultMessageCheckpointService implements MessageCheckpointService {
    constructor(private readonly deps: MessageCheckpointServiceDeps) {}

    /**
   * capture 事务（扫描持锁 + 建点）在 {@link CheckpointCapture.captureInTransaction}。
   */
    async capture(sessionId: string, projectId: string, messageId: string): Promise<void> {
        await this.deps.conn.transaction(async (tx) => {
            await CheckpointCapture.captureInTransaction(tx, { sessionId, projectId, messageId });
        });
    }

    /**
   * backfill 三段式（段 0 短路判定 + 段 1 定位空窗 + 段 2 短事务补写）在
   * {@link BackfillRunner.run}。
   *
   * nm-style: keep-public — MessageCheckpointService 端口方法；run-agent-turn 发送编排单点消费。
   */
    async backfillMissingBaselines(sessionId: string, projectId: string, scope?: AbortScope): Promise<void> {
        await BackfillRunner.run({ conn: this.deps.conn }, { sessionId, projectId, scope });
    }

    /**
   * {@link release} 的默认实现：直接用连接构造 repo 删行。
   *
   * 单条 delete 不值得再裹一层事务——`deleteCheckpointsForMessages` 自己按
   * ≤900 变量分块发确定 SQL，没有中间态。幂等：消息没有 checkpoint 时 repo 层
   * 也不会抛错。
   */
    async release(sessionId: string, messageId: string): Promise<void> {
        const { checkpointRepo } = MessageCheckpointFactory.createRepoDeps(this.deps.conn);
        await checkpointRepo.deleteCheckpointsForMessages(sessionId, [messageId]);
    }
}
