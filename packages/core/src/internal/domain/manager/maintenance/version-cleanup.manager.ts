/**
 * version-cleanup：引用现算的版本清理。
 *
 * 判定 = 非当前版本 ∧ 不被任何存活锚点 record 引用 ∧ 该路径无引用版本数超出
 * 保留上限 → 删最旧。引用集按 version 单键匹配（全局 PK 全库唯一，record 条目
 * 里的相对路径仅用于恢复时的前缀拼接，不参与引用匹配）；「当前版本」= 版本号
 * 命中某 file entry 的 head_version。孤儿 record 不保护任何版本——引用集只算
 * 存活锚点（被撤销轮次的版本按「无引用」收走，PRD 已决 reset --hard 预期）。
 *
 * 保留上限 run 时每次现读（原装配点注入的「读偏好 + parse」口径逐字内联进 run，
 * novel-master-bootstrap 装配段同款：偏好值落在 nm-preferences KKV 模块、直读
 * 仓储，未设置即 undefined 回落默认；设置改动当轮生效）；挑选算法（纯段）在
 * `domain/component/vfs/vfs-version-retention-calculator`。
 *
 * 现算路线：不加「版本 → 检查点」反向索引，清理时只解「存活锚点 DISTINCT
 * record_hash」对应的记录（去重后数量有限，解析是毫秒级字符串操作）。
 * blob 回收由 vfs_revision 上的触发器在删行时接管，本任务不碰 blob。
 *
 * 风险 4 双保险：候选现算与逐批删除之间其他写事务可插队（候选在批间让步时被
 * 回滚强制回退、或被新锚点引用），因此每批的删除语句
 * （deleteByParams）在 SQL 层按同一 version 单键口径再验一次「非当前版本 ∧
 * 不被存活锚点引用」——本任务的集合计算只是第一道闸，误删无第二道兜底的事
 * 不会发生。
 *
 * @module domain/manager/maintenance/version-cleanup
 */

import { CheckpointPayload } from "@/internal/domain/component/message-checkpoint/checkpoint-payload-codec.js";
import { VfsVersionRetentionCalculator } from "@/internal/domain/component/vfs/vfs-version-retention-calculator.js";
import { PREFERENCES_MODULE, PREF_KEY_VFS_VERSION_RETENTION_LIMIT, VfsVersionRetention } from "@/api/model/persistent-preferences/preference-keys.js";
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
    private get messageCheckpointRepository() { return this.container.get("messageCheckpointRepository"); }

    async run({ batchBudget, onProgress }: MaintenanceRunContext): Promise<Result<{ done: boolean }, AppError>> {
        // 保留上限现读（原装配点注入的「读偏好 + parse」口径逐字内联，novel-master-bootstrap
        // 装配段同款）：偏好值落在 nm-preferences KKV 模块，直读仓储（未设置即 null →
        // undefined）——与偏好管理器 getPreference 同一存储同一口径。
        const entryResult = await this.kkvRepository.get(PREFERENCES_MODULE, PREF_KEY_VFS_VERSION_RETENTION_LIMIT);
        if (!entryResult.ok) {
            return Result.err(entryResult.error);
        }
        const limit = VfsVersionRetention.parse(entryResult.value == null ? undefined : entryResult.value.value);
        const entryRepo = this.vfsEntryRepository;
        const revisionRepo = this.vfsRevisionRepository;
        const checkpointRepo = this.messageCheckpointRepository;
        const [filesResult, aliveHashesResult, rowsResult] = await Promise.all([
            // 当前版本集合 = 全部 file entry 的 head_version（0 = 尚无版本，不入集合）。
            // 读失败按任务失败收场（runAllAtStartup / schedule 的吞错通道兜住），
            // 决不能按「无当前版本」续跑——那会把全部 live head 当成可清理候选。
            entryRepo.queryByPrefix("/", "file"),
            checkpointRepo.listAliveRecordHashes(),
            revisionRepo.queryByParams({}),
        ]);
        if (!filesResult.ok) {
            return Result.err(filesResult.error);
        }
        if (!aliveHashesResult.ok) {
            return Result.err(aliveHashesResult.error);
        }
        const referencedRecords = await checkpointRepo.queryRecordsByParams({ recordHashes: [...aliveHashesResult.value] });
        if (!referencedRecords.ok) {
            return Result.err(referencedRecords.error);
        }
        if (!rowsResult.ok) {
            return Result.err(rowsResult.error);
        }
        const referencedVersions = new Set<number>();
        for (const row of referencedRecords.value) {
            for (const entry of CheckpointPayload.decode(row.payload)) {
                referencedVersions.add(entry.version);
            }
        }
        const currentVersions = new Set<number>();
        for (const file of filesResult.value) {
            if (file.version > 0) {
                currentVersions.add(file.version);
            }
        }
        const victims = VfsVersionRetentionCalculator.collectExcessVersions(rowsResult.value, currentVersions, referencedVersions, limit);
        let purged = 0;
        let batch = 0;
        for (let offset = 0; offset < victims.length; offset += batchBudget) {
            const chunk = victims.slice(offset, offset + batchBudget);
            // 每批一个小事务：中断后重跑按剩余候选重来（候选现算，天然幂等）。
            const out = await this.transactional(async (self) => {
                const deleted = await self.vfsRevisionRepository.deleteByParams({ versions: chunk });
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
