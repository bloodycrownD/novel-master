/**
 * Message checkpoint manager.
 *
 * @module domain/manager/message-checkpoint/message-checkpoint.manager
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { RollbackErrorGuards } from "@/internal/domain/component/message-checkpoint/rollback-error-guards.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/**
 * Scans session files and writes a checkpoint tree (files only, no empty dirs).
 */
export class MessageCheckpointManager extends BaseManager {
    protected readonly row = "messageCheckpointManager";

    private get messageCheckpointRepository() { return this.container.get("messageCheckpointRepository"); }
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
            const record = await self.sessionFilesManager.encodeRecord(projectId, sessionId);
            if (!record.ok) {
                return Result.err(record.error);
            }
            if (record.value != null) {
                const inserted = await self.messageCheckpointRepository.insert({ sessionId, messageId, createdAtMs: Date.now(), record: record.value });
                if (!inserted.ok) {
                    return Result.err(inserted.error);
                }
            }
            return Result.ok(undefined);
        });
    }

    /** 删除指定消息的检查点锚点。 */
    async release(sessionId: string, messageId: string): Promise<Result<void, AppError>> {
        const deleted = await this.messageCheckpointRepository.deleteByParams({ sessionId, messageIds: [messageId] });
        if (!deleted.ok) {
            return Result.err(deleted.error);
        }
        return Result.ok(undefined);
    }

    isVfsDegradable(error: unknown): boolean {
        return RollbackErrorGuards.isVfsDegradable(error);
    }
}
