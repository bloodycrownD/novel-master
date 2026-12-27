/**
 * VFS 版本保留的候选挑选算法（纯段）。
 *
 * IO 编排（读 entry head / 存活快照引用集 / 全量路径版本行、分批删除）在
 * `domain/manager/maintenance/version-cleanup`；本模块零 IO。
 *
 * 版本号在 (path, version) 复合主键下可跨路径重复，因此当前版本与快照引用都按
 * 「路径 + 版本号」成对匹配；输入行已按 (path, 创建序 rowid) 排序，
 * 每路径保留最近 limit 份候选，更旧的删。
 *
 * @module domain/component/vfs/vfs-version-retention-calculator
 */

import type { VfsRevisionPathVersionPair } from "@/internal/domain/repository/vfs/port/vfs-revision.port.js";

function pairKey(row: VfsRevisionPathVersionPair): string {
    return `${row.path}\u0000${row.version}`;
}

/**
 * 按路径分组算出「超限的无引用版本」：候选 = 非当前 ∧ 未被存活快照引用；
 * 每路径保留最近 limit 份候选，更旧的删（输入按创建序，取最旧）。
 */
// nm-style: keep-public — 候选现算判据（非当前 ∧ 未被存活锚点引用 + 每路径保留最近 limit）是清理风险 4 双保险的第一道闸，本模块零 IO、判据独立于任务编排；唯一生产调用方 version-cleanup.manager 只消费 victim 集合，内联会把分桶与截断规则埋进任务主链。
// nm-style: keep-local — 候选现算的独立算法段（风险 4 双保险的第一道闸：非当前 ∧ 未被存活锚点引用 + 每路径保留最近 limit），内联会把分桶与截断规则埋进任务主链。
export const VfsVersionRetentionCalculator = {
    /** nm-style: keep-public — 候选现算判据（非当前 ∧ 未被存活锚点引用 + 每路径保留最近 limit）是清理风险 4 双保险的第一道闸，本模块零 IO、判据独立于任务编排；唯一生产调用方 version-cleanup.manager 只消费 victim 集合，内联会把分桶与截断规则埋进任务主链。 */
    collectExcessVersions(rows: ReadonlyArray<{ readonly path: string; readonly version: string }>, currentVersions: ReadonlyArray<VfsRevisionPathVersionPair>, referencedVersions: ReadonlyArray<VfsRevisionPathVersionPair>, limit: number): VfsRevisionPathVersionPair[] {
        const currentKeys = new Set(currentVersions.map(pairKey));
        const referencedKeys = new Set(referencedVersions.map(pairKey));
        const perPath = new Map<string, VfsRevisionPathVersionPair[]>();
        for (const row of rows) {
            if (currentKeys.has(pairKey(row)) || referencedKeys.has(pairKey(row))) {
                continue;
            }
            const pair: VfsRevisionPathVersionPair = { path: row.path, version: row.version };
            const bucket = perPath.get(row.path);
            if (bucket == null) {
                perPath.set(row.path, [pair]);
            } else {
                bucket.push(pair);
            }
        }
        const victims: VfsRevisionPathVersionPair[] = [];
        for (const candidates of perPath.values()) {
            if (candidates.length <= limit) {
                continue;
            }
            victims.push(...candidates.slice(0, candidates.length - limit));
        }
        return victims;
    },
} as const;
