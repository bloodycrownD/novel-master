/**
 * 检查点 capture 事务（message-checkpoint.service.capture 的事务体收口）。
 *
 * @remarks `SessionFiles.encodeRecord` 移入事务内执行，持锁扫描避免并发 capture
 * 捕获陈旧 head；扫描谓词 `entry_kind='file'` 已在 mapper 语句内（目录行不入
 * payload），空树不建点语义保留。
 *
 * @module domain/manager/message-checkpoint/checkpoint-capture
 */

import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { SessionFiles } from "@/internal/domain/manager/message-checkpoint/list-session-files.manager.js";

/** 检查点 capture 事务操作（原 CheckpointCapture 对象字面量补成类，登记内部行 checkpointCapture——对象装配拍板②）。 */
export class CheckpointCapture {
    /** 扫描会话文件并写入检查点树（只含文件，不含空目录）。 */
    @Transactional
    async captureInTransaction(tx: TxRepositories, params: { readonly sessionId: string; readonly projectId: string; readonly messageId: string }): Promise<void> {
        // 扫描在事务内调：用绑定 tx 的 entry repo 持锁扫描，
        // 避免并发 capture 读到未提交的 head（V8）。
        // 事务回调内必须经回调传入的 tx 取件（tx.get）——外层 this.repos.get 会撞
        // 驱动层 AsyncMutex 不可重入（tdbc 驱动 mutex 语义），那是死锁不是报错。
        const entryRepo = tx.get(SqliteVfsEntryRepository);
        const checkpointRepo = tx.get(SqliteMessageCheckpointRepository);
        const { sessionId, projectId, messageId } = params;
        const record = await SessionFiles.encodeRecord(entryRepo, projectId, sessionId);
        if (record == null) {
            return;
        }

        await checkpointRepo.insertCheckpoint({ sessionId, messageId, createdAtMs: Date.now(), record });
    }
}
