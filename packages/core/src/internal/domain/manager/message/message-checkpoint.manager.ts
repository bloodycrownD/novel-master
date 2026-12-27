/**
 * Message checkpoint manager.
 *
 * @module domain/manager/message/message-checkpoint.manager
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { assert } from "@/api/common/util/assert.js";
import { RollbackErrorGuards } from "@/internal/domain/component/message/rollback-error-guards.js";
import { CheckpointPayload } from "@/internal/domain/component/message/checkpoint-payload-codec.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { SessionFilesManager } from "./session-files.manager.js";

/**
 * 记快照：给会话工作区的文件记版本，把这一刻工作区的样子写成一条快照记录，并挂到消息上。
 */
export class MessageCheckpointManager extends BaseManager {
    protected readonly row = "messageCheckpointManager";

    private get checkpointRecordRepository() { return this.container.get("checkpointRecordRepository"); }
    private get messageManager() { return this.container.get("messageManager"); }
    // nm-style: keep-public — 依赖取值属性按 nm-tmp-rule 3.11 统一写法，单点使用也照写。
    private get vfsEntryRepository() { return this.container.get("vfsEntryRepository"); }
    // nm-style: keep-public — 依赖取值属性按 nm-tmp-rule 3.11 统一写法，单点使用也照写。
    private get vfsVersionManager() { return this.container.get("vfsVersionManager"); }
    // nm-style: keep-public — 依赖取值属性按 nm-tmp-rule 3.11 统一写法，单点使用也照写。

    /** 给会话工作区的文件记版本，并把这一刻的样子记成快照挂到消息上。 */
    // nm-style: keep-public — 登记行对外的唯一入口，调用方经行名取件调用，不内联。
    async capture(sessionId: string, projectId: string, messageId: string): Promise<Result<void, AppError>> {
        return this.transactional(async (self) => {
            const workplaceRoot = SessionFilesManager.workplaceRoot(projectId, sessionId);
            const heads = await self.vfsEntryRepository.queryByPrefix(workplaceRoot, "file");
            if (!heads.ok) {
                return Result.err(heads.error);
            }
            const recorded = await self.vfsVersionManager.record(heads.value.map((head) => head.path), "agent", "valid");
            if (!recorded.ok) {
                return Result.err(recorded.error);
            }
            // 记下此刻工作区的样子（相对路径 → 版本号）；没有文件也是一份快照。
            const snapshotHeads = await self.vfsEntryRepository.queryByPrefix(workplaceRoot, "file");
            if (!snapshotHeads.ok) {
                return Result.err(snapshotHeads.error);
            }
            // 上一步记完版本，文件条目的当前版本号一定有值。
            const entries: Parameters<typeof CheckpointPayload.encode>[0][number][] = [];
            for (const head of snapshotHeads.value) {
                assert(head.version != null, `[invariant] live file head without version: ${head.path}`);
                entries.push({ path: head.path.slice(workplaceRoot.length + 1), version: head.version });
            }
            // 截断点取此刻最大的版本号：版本号按时间递增，比它新的都是这份快照之后才产生的。
            const record = { ...CheckpointPayload.encode(entries), snapshotVersion: entries.reduce((max, entry) => (entry.version > max ? entry.version : max), "") };
            const inserted = await self.checkpointRecordRepository.insertRecord(record);
            if (!inserted.ok) {
                return Result.err(inserted.error);
            }
            const updated = await self.messageManager.updateByParams(sessionId, messageId, { checkpointRecordHash: record.recordHash });
            if (!updated.ok) {
                return Result.err(updated.error);
            }
            return Result.ok(undefined);
        });
    }

    isVfsDegradable(error: unknown): boolean {
        return RollbackErrorGuards.isVfsDegradable(error);
    }
}
