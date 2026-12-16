/**
 * 检查点 capture 事务：先给这次范围内的文件各记一版（来源 agent），再把版本号写进清单。
 *
 * @module domain/manager/message-checkpoint/checkpoint-capture
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { SessionFiles } from "@/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repository/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import type { TxScope } from "@/internal/infra/tdbc/ports/repository-manager.port.js";

/** 检查点 capture 事务操作（登记内部行 checkpointCapture）。 */
export class CheckpointCapture {
    /** 给范围内文件记版本并写入检查点树（只含文件，不含空目录）。 */
    // nm-style: keep-public — capture 事务体：MessageCheckpointManager.capture 在事务回调内调用。
    async captureInTransaction(tx: TxScope, params: { readonly sessionId: string; readonly projectId: string; readonly messageId: string }): Promise<Result<void, AppError>> {
        const checkpointRepo = tx.get(SqliteMessageCheckpointRepository);
        const entryRepo = tx.get(SqliteVfsEntryRepository);
        const { sessionId, projectId, messageId } = params;
        const heads = await entryRepo.listFileHeadsUnderPrefix(SessionFiles.workplaceRoot(projectId, sessionId));
        if (heads.length > 0) {
            const recorded = await tx.get("vfsVersionManager").record(heads.map((head) => head.path), "agent", "valid");
            if (!recorded.ok) {
                return Result.err(recorded.error);
            }
        }
        const record = await CoreContainer.get("sessionFiles").encodeRecordInTransaction(tx, projectId, sessionId);
        if (record != null) {
            await checkpointRepo.insertCheckpoint({ sessionId, messageId, createdAtMs: Date.now(), record });
        }
        return Result.ok(undefined);
    }
}
