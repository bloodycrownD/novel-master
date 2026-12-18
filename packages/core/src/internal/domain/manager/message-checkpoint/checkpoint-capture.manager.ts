/**
 * 检查点 capture 事务：先给这次范围内的文件各记一版（来源 agent），再把版本号写进清单。
 *
 * @module domain/manager/message-checkpoint/checkpoint-capture
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { SessionFiles } from "@/internal/domain/manager/message-checkpoint/list-session-files.manager.js";

/** 检查点 capture 事务操作（登记内部行 checkpointCapture）。 */
export class CheckpointCapture extends BaseManager {
    protected readonly row = "checkpointCapture";

    /** 给范围内文件记版本并写入检查点树（只含文件，不含空目录）。 */
    // nm-style: keep-public — capture 事务体：MessageCheckpointManager.capture 在事务回调内调用。
    async capture(params: { readonly sessionId: string; readonly projectId: string; readonly messageId: string }): Promise<Result<void, AppError>> {
        const checkpointRepository = this.container.get("messageCheckpointRepository");
        const entryRepository = this.container.get("vfsEntryRepository");
        const { sessionId, projectId, messageId } = params;
        const heads = await entryRepository.queryByPrefix({ pathPrefix: SessionFiles.workplaceRoot(projectId, sessionId), entryKind: "file" });
        if (!heads.ok) {
            return Result.err(heads.error);
        }
        if (heads.value.length > 0) {
            const recorded = await this.container.get("vfsVersionManager").record(heads.value.map((head) => head.path), "agent", "valid");
            if (!recorded.ok) {
                return Result.err(recorded.error);
            }
        }
        const record = await this.container.get("sessionFiles").encodeRecord(projectId, sessionId);
        if (!record.ok) {
            return Result.err(record.error);
        }
        if (record.value != null) {
            const inserted = await checkpointRepository.insertCheckpoint({ sessionId, messageId, createdAtMs: Date.now(), record: record.value });
            if (!inserted.ok) {
                return Result.err(inserted.error);
            }
        }
        return Result.ok(undefined);
    }
}
