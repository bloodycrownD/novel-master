/**
 * Message checkpoint manager.
 *
 * @module domain/manager/message/message-checkpoint.manager
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { RollbackErrorGuards } from "@/internal/domain/component/message/rollback-error-guards.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/**
 * Scans session files and writes a checkpoint tree (files only, no empty dirs).
 */
export class MessageCheckpointManager extends BaseManager {
    protected readonly row = "messageCheckpointManager";

    private get checkpointRecordRepository() { return this.container.get("checkpointRecordRepository"); }
    private get messageRepository() { return this.container.get("messageRepository"); }
    // nm-style: keep-public — 依赖取值属性按 nm-tmp-rule 3.11 统一写法，单点使用也照写。
    private get vfsVersionManager() { return this.container.get("vfsVersionManager"); }
    private get sessionFilesManager() { return this.container.get("sessionFilesManager"); }

    /** 给范围内文件记版本并写入检查点树（只含文件，不含空目录）。 */
 // nm-style: keep-public — 登记行对外的唯一入口，调用方经行名取件调用，不内联。
    async capture(sessionId: string, projectId: string, messageId: string): Promise<Result<void, AppError>> {
        return this.transactional(async (self) => {
            const heads = await self.sessionFilesManager.listHeads(projectId, sessionId);
            if (!heads.ok) {
                return Result.err(heads.error);
            }
            if (heads.value.length > 0) {
                const recorded = await self.vfsVersionManager.record(heads.value.map((head) => head.path), "agent", "valid");
                if (!recorded.ok) {
                    return Result.err(recorded.error);
                }
            }
            const record = await self.sessionFilesManager.captureWorkplaceRecord(projectId, sessionId);
            if (!record.ok) {
                return Result.err(record.error);
            }
            if (record.value != null) {
                const inserted = await self.checkpointRecordRepository.insertRecord(record.value);
                if (!inserted.ok) {
                    return Result.err(inserted.error);
                }
                const updated = await self.messageRepository.updateByParams(messageId, { checkpointRecordHash: record.value.recordHash });
                if (!updated.ok) {
                    return Result.err(updated.error);
                }
            }
            return Result.ok(undefined);
        });
    }

    /** 清掉指定消息的检查点指针。 */
    async release(sessionId: string, messageId: string): Promise<Result<void, AppError>> {
        const found = await this.messageRepository.queryById(messageId);
        if (!found.ok) {
            return Result.err(found.error);
        }
        if (found.value == null || found.value.sessionId !== sessionId) {
            return Result.ok(undefined);
        }
        const updated = await this.messageRepository.updateByParams(messageId, { checkpointRecordHash: null });
        if (!updated.ok) {
            return Result.err(updated.error);
        }
        return Result.ok(undefined);
    }

    isVfsDegradable(error: unknown): boolean {
        return RollbackErrorGuards.isVfsDegradable(error);
    }
}
