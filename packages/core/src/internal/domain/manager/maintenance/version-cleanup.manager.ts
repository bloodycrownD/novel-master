/**
 * version-cleanup：按会话快照截断点现算的版本清理。
 *
 * - 当前版本集合 = 全部 file entry 的 `(entry.path, head_version)`（head_version 为 null 不入）；
 * - 会话工作区下的路径：按会话取所有带快照消息的最大截断点（空串不参与），
 *   可删条件 = 非当前版本 ∧ 同一文件存在比它新、不晚于截断上限的版本；
 *   会话没有截断上限时走下面的保留上限规则；
 * - 其余路径（模板、技能、无快照会话）：非当前版本按创建序每路径保留最近 limit 个。
 *
 * 保留上限 run 时每次现读（偏好值落在 nm-preferences KKV 模块、直读仓储，未设置即
 * undefined 回落默认；设置改动当轮生效）；挑选算法（纯段）在
 * `domain/component/vfs/vfs-version-retention-calculator`。
 *
 * 每批删除语句（deleteByParams 传 pairs）在 SQL 层再验一次当前版本保活，
 * 防止候选计算与删除之间当前版本被拨回的插队。
 *
 * @module domain/manager/maintenance/version-cleanup
 */

import { VfsVersionRetentionCalculator } from "@/internal/domain/component/vfs/vfs-version-retention-calculator.js";
import { PREFERENCES_MODULE, PREF_KEY_VFS_VERSION_RETENTION_LIMIT, VfsVersionRetention } from "@/api/model/persistent-preferences/preference-keys.js";
import type { VfsRevisionPathVersionPair } from "@/internal/domain/repository/vfs/port/vfs-revision.port.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { MaintenanceRunContext, MaintenanceTask } from "../../../infra/task-scheduler/maintenance-task.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/**
 * version-cleanup 任务：保留上限 run 时每次现读（见模块头注释）。
 * 管理器不碰连接：取仓储走仓储行，开事务走 `transactional`。
 */
export class VersionCleanup extends BaseManager implements MaintenanceTask {
    protected readonly row = "versionCleanup";

    readonly id = "version-cleanup" as const;

    private get kkvRepository() { return this.container.get("kkvRepository"); }
    private get vfsEntryRepository() { return this.container.get("vfsEntryRepository"); }
    private get vfsRevisionRepository() { return this.container.get("vfsRevisionRepository"); }
    private get messageRepository() { return this.container.get("messageRepository"); }

    async run({ batchBudget, onProgress }: MaintenanceRunContext): Promise<Result<{ done: boolean }, AppError>> {
        const entryResult = await this.kkvRepository.get(PREFERENCES_MODULE, PREF_KEY_VFS_VERSION_RETENTION_LIMIT);
        if (!entryResult.ok) {
            return Result.err(entryResult.error);
        }
        const limit = VfsVersionRetention.parse(entryResult.value == null ? undefined : entryResult.value.value);
        const entryRepo = this.vfsEntryRepository;
        const revisionRepo = this.vfsRevisionRepository;
        const messageRepo = this.messageRepository;
        const [filesResult, ceilingsResult, rowsResult] = await Promise.all([
            // 当前版本集合 = 全部 file entry 的 (path, head_version)（null = 尚无版本，不入集合）。
            // 读失败按任务失败收场，决不能按「无当前版本」续跑——那会把全部 live head 当成可清理候选。
            entryRepo.queryByPrefix("/", "file"),
            messageRepo.listSnapshotCeilings(),
            revisionRepo.queryByParams({}),
        ]);
        if (!filesResult.ok) {
            return Result.err(filesResult.error);
        }
        if (!ceilingsResult.ok) {
            return Result.err(ceilingsResult.error);
        }
        if (!rowsResult.ok) {
            return Result.err(rowsResult.error);
        }
        const currentVersions: VfsRevisionPathVersionPair[] = [];
        for (const file of filesResult.value) {
            if (file.version != null && file.version.length > 0) {
                currentVersions.push({ path: file.path, version: file.version });
            }
        }
        const victims = VfsVersionRetentionCalculator.collectExcessVersions(rowsResult.value, currentVersions, ceilingsResult.value, limit);
        let purged = 0;
        let batch = 0;
        for (let offset = 0; offset < victims.length; offset += batchBudget) {
            const chunk = victims.slice(offset, offset + batchBudget);
            // 每批一个小事务：中断后重跑按剩余候选重来（候选现算，天然幂等）。
            const out = await this.transactional(async (self) => {
                const deleted = await self.vfsRevisionRepository.deleteByParams({ pairs: chunk });
                if (!deleted.ok) {
                    return Result.err(deleted.error);
                }
                return Result.ok(undefined);
            });
            if (!out.ok) {
                return Result.err(out.error);
            }
            purged += chunk.length;
            batch += 1;
            await onProgress?.({ batch, purged });
            // 批间让步：让出事件循环（宏任务），界面不出现长时间无响应。
            await new Promise<void>((resolve) => setImmediate(resolve));
        }
        return Result.ok({ done: true });
    }
}
