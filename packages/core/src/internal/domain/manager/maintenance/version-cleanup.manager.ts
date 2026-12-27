/**
 * version-cleanup：引用现算的版本清理。
 *
 * 版本号在 `(path, version)` 复合主键下可跨路径重复（会话分叉 / 复制沿用原版本号），
 * 因此引用与当前版本全部按「路径 + 版本号」成对匹配，不再按 version 单键：
 * - 当前版本集合 = 全部 file entry 的 `(entry.path, head_version)`（head_version 为 null 不入）；
 * - 存活快照引用集合 = 遍历存活消息行的检查点来源（带 session_id / project_id / payload），
 *   把 payload 条目里的 workplace 相对路径按该会话 workplace 根拼成绝对路径，得到
 *   `(绝对路径, 版本号)` 对——只有同一会话的消息快照才保护该会话 workplace 下的版本行，
 *   不跨会话误保活，也不漏保活；
 * - 候选 = 非当前版本 ∧ 未被存活快照引用 ∧ 该路径无引用版本数超出保留上限 → 删最旧
 *   （最旧按创建序，不是版本号大小）。孤儿 record 不保护任何版本——引用集只算存活消息
 *   行上的检查点记录（被撤销轮次的版本按「无引用」收走，reset --hard 预期）。
 *
 * 保留上限 run 时每次现读（偏好值落在 nm-preferences KKV 模块、直读仓储，未设置即
 * undefined 回落默认；设置改动当轮生效）；挑选算法（纯段）在
 * `domain/component/vfs/vfs-version-retention-calculator`。
 *
 * 风险 4 双保险：候选现算与逐批删除之间其他写事务可插队，因此每批删除语句
 * （deleteByParams 传 pairs）在 SQL 层按同一路径感知口径再验一次
 * 「(path, version) 非当前版本 ∧ 不被存活消息快照按同会话 root 拼接路径引用」——
 * 集合计算只是第一道闸，误删无第二道兜底的事不会发生。
 *
 * @module domain/manager/maintenance/version-cleanup
 */

import { CheckpointPayload } from "@/internal/domain/component/message/checkpoint-payload-codec.js";
import { VfsVersionRetentionCalculator } from "@/internal/domain/component/vfs/vfs-version-retention-calculator.js";
import { PREFERENCES_MODULE, PREF_KEY_VFS_VERSION_RETENTION_LIMIT, VfsVersionRetention } from "@/api/model/persistent-preferences/preference-keys.js";
import { Path } from "@/api/common/util/path.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import type { VfsRevisionPathVersionPair } from "@/internal/domain/repository/vfs/port/vfs-revision.port.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { MaintenanceRunContext, MaintenanceTask } from "../../../infra/task-scheduler/maintenance-task.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/**
 * version-cleanup 任务（原 createVersionCleanupTask 工厂补成类，对象装配
 * 红线「不许工厂函数造对象」）：保留上限 run 时每次现读（见模块头注释）。
 * 管理器不碰连接：取仓储走仓储行，开事务走 `transactional`。
 */
export class VersionCleanup extends BaseManager implements MaintenanceTask {
    protected readonly row = "versionCleanup";

    readonly id = "version-cleanup" as const;

    private get kkvRepository() { return this.container.get("kkvRepository"); }
    private get vfsEntryRepository() { return this.container.get("vfsEntryRepository"); }
    private get vfsRevisionRepository() { return this.container.get("vfsRevisionRepository"); }
    private get checkpointRecordRepository() { return this.container.get("checkpointRecordRepository"); }

    async run({ batchBudget, onProgress }: MaintenanceRunContext): Promise<Result<{ done: boolean }, AppError>> {
        // 保留上限现读（原装配点注入的「读偏好 + parse」口径逐字内联）：偏好值落在 nm-preferences
        // KKV 模块，直读仓储（未设置即 null → undefined）——与偏好管理器 getPreference 同一存储同一口径。
        const entryResult = await this.kkvRepository.get(PREFERENCES_MODULE, PREF_KEY_VFS_VERSION_RETENTION_LIMIT);
        if (!entryResult.ok) {
            return Result.err(entryResult.error);
        }
        const limit = VfsVersionRetention.parse(entryResult.value == null ? undefined : entryResult.value.value);
        const entryRepo = this.vfsEntryRepository;
        const revisionRepo = this.vfsRevisionRepository;
        const checkpointRepo = this.checkpointRecordRepository;
        const [filesResult, aliveRefsResult, rowsResult] = await Promise.all([
            // 当前版本集合 = 全部 file entry 的 (path, head_version)（null = 尚无版本，不入集合）。
            // 读失败按任务失败收场（runAllAtStartup / schedule 的吞错通道兜住），
            // 决不能按「无当前版本」续跑——那会把全部 live head 当成可清理候选。
            entryRepo.queryByPrefix("/", "file"),
            checkpointRepo.listAliveReferences(),
            revisionRepo.queryByParams({}),
        ]);
        if (!filesResult.ok) {
            return Result.err(filesResult.error);
        }
        if (!aliveRefsResult.ok) {
            return Result.err(aliveRefsResult.error);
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
        const referencedVersions: VfsRevisionPathVersionPair[] = [];
        for (const reference of aliveRefsResult.value) {
            const root = VfsRoots.sessionWorkplace(reference.projectId, reference.sessionId);
            for (const entry of CheckpointPayload.decode(reference.payload)) {
                const absolutePath = Path.join(root, entry.path);
                if (absolutePath.ok) {
                    referencedVersions.push({ path: absolutePath.value, version: entry.version });
                }
            }
        }
        const victims = VfsVersionRetentionCalculator.collectExcessVersions(rowsResult.value, currentVersions, referencedVersions, limit);
        let purged = 0;
        let batch = 0;
        for (let offset = 0; offset < victims.length; offset += batchBudget) {
            const chunk = victims.slice(offset, offset + batchBudget);
            // 每批一个小事务：中断后重跑按剩余候选重来（候选现算，天然幂等）。
            const out = await this.transactional(async (self) => {
                // 按 (path, version) 成对删：SQL 内再按路径感知口径验当前版本与存活快照引用。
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
            // 批间让步：让出事件循环（宏任务），界面不出现长时间无响应（验收 prd.md:252）。
            await new Promise<void>((resolve) => setImmediate(resolve));
        }
        return Result.ok({ done: true });
    }
}
