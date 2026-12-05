/**
 * version-cleanup：引用现算的版本清理（§3.2 清理拍板 + §3.5 任务清单）。
 *
 * 判定 = 非当前版本 ∧ 不被任何存活锚点 record 引用 ∧ 该路径无引用版本数超出
 * 保留上限 → 删最旧。引用集按 version 单键匹配（全局 PK 全库唯一，record 条目
 * 里的相对路径仅用于恢复时的前缀拼接，不参与引用匹配）；「当前版本」= 版本号
 * 命中某 file entry 的 head_version。孤儿 record 不保护任何版本——引用集只算
 * 存活锚点（被撤销轮次的版本按「无引用」收走，PRD 已决 reset --hard 预期）。
 *
 * 现算路线拍板：不加「版本 → 检查点」反向索引，清理时只解「存活锚点 DISTINCT
 * record_hash」对应的记录（去重后数量有限，解析是毫秒级字符串操作）。
 * blob 回收由 vfs_revision 上的触发器在删行时接管，本任务不碰 blob。
 *
 * 风险 4 双保险：候选现算与逐批删除之间其他写事务可插队（候选在批间让步时被
 * resetHeadToVersion 拨回 head、或被新锚点引用），因此每批的删除语句
 * （deleteByVersions）在 SQL 层按同一 version 单键口径再验一次「非当前版本 ∧
 * 不被存活锚点引用」——本任务的集合计算只是第一道闸，误删无第二道兜底的事
 * 不会发生。
 *
 * @module domain/maintenance/tasks/version-cleanup
 */

import { createPersistentPreferences } from "@/service/persistent-preferences/create-persistent-preferences.js";
import { PREF_KEY_VFS_VERSION_RETENTION_LIMIT, VfsVersionRetention } from "@/service/persistent-preferences/impl/preference-keys.js";
import { SqliteMessageCheckpointRepository } from "@/domain/message-checkpoint/repositories/impl/sqlite-message-checkpoint.repository.js";
import type { VfsRevisionRepository } from "@/domain/vfs/repositories/vfs-revision.port.js";
import { SqliteVfsEntryRepository } from "@/domain/vfs/repositories/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "@/domain/vfs/repositories/impl/sqlite-vfs-revision.repository.js";
import type { MaintenanceRunContext, MaintenanceTask } from "../maintenance-registry.js";

/**
 * 按路径分组算出「超限的无引用版本」：候选 = 非当前 ∧ 未被存活锚点引用；
 * 每路径保留最近 limit 份候选，更旧的删（version 升序取最旧）。
 * 输入行已按 (path, version) 排序（listAllPathVersions 走 idx_vfs_revision_path）。
 */
// nm-style: keep-local — 候选现算的独立算法段（风险 4 双保险的第一道闸：非当前 ∧ 未被存活锚点引用 + 每路径保留最近 limit），内联会把分桶与截断规则埋进任务主链。
function collectExcessVersions(rows: ReadonlyArray<{ path: string; version: number }>, currentVersions: ReadonlySet<number>, referencedVersions: ReadonlySet<number>, limit: number): number[] {
    const perPath = new Map<string, number[]>();
    for (const row of rows) {
        if (currentVersions.has(row.version) || referencedVersions.has(row.version)) {
            continue;
        }
        const bucket = perPath.get(row.path);
        if (bucket == null) {
            perPath.set(row.path, [row.version]);
        } else {
            bucket.push(row.version);
        }
    }
    const victims: number[] = [];
    for (const candidates of perPath.values()) {
        if (candidates.length <= limit) {
            continue;
        }
        victims.push(...candidates.slice(0, candidates.length - limit));
    }
    return victims;
}

export const VersionCleanupTask: MaintenanceTask = {
    id: "version-cleanup",
    async run({ conn, batchBudget, onProgress }: MaintenanceRunContext): Promise<{ done: boolean }> {
        // 保留上限读取走共享口径 VfsVersionRetention.parse（缺省/非法回落 20，变更点 41；设置入口归 Step 17）。
        const rawLimit = await createPersistentPreferences(conn).getPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT);
        const limit = VfsVersionRetention.parse(rawLimit.ok ? rawLimit.value : undefined);
        const entryRepo = new SqliteVfsEntryRepository(conn);
        const revisionRepo: VfsRevisionRepository = new SqliteVfsRevisionRepository(conn);
        const checkpointRepo = new SqliteMessageCheckpointRepository(conn);
        const [currentVersions, referencedVersions, rows] = await Promise.all([
            // 当前版本集合 = 全部 file entry 的 head_version（0 = 尚无版本，不入集合）。
            // 读失败按任务失败收场（runAllAtStartup / schedule 的吞错通道兜住），
            // 决不能按「无当前版本」续跑——那会把全部 live head 当成可清理候选。
            entryRepo.scanFileEntriesWithMeta().then((files) => {
                if (!files.ok) {
                    throw files.error;
                }
                const current = new Set<number>();
                for (const file of files.value) {
                    if (file.headVersion > 0) {
                        current.add(file.headVersion);
                    }
                }
                return current;
            }),
            checkpointRepo.listVersionsReferencedByAliveAnchors(),
            revisionRepo.listAllPathVersions(),
        ]);
        const victims = collectExcessVersions(rows, currentVersions, referencedVersions, limit);
        let purged = 0;
        let batch = 0;
        for (let offset = 0; offset < victims.length; offset += batchBudget) {
            const chunk = victims.slice(offset, offset + batchBudget);
            // 每批一个小事务：中断后重跑按剩余候选重来（候选现算，天然幂等）。
            await conn.transaction(async (tx) => {
                await new SqliteVfsRevisionRepository(tx).deleteByVersions(chunk);
            });
            purged += chunk.length;
            batch += 1;
            await onProgress?.({ batch, purged });
            // 批间让步：让出事件循环（宏任务），界面不出现长时间无响应（验收 prd.md:252）。
            await new Promise<void>((resolve) => setImmediate(resolve));
        }
        return { done: true };
    },
} as const;
