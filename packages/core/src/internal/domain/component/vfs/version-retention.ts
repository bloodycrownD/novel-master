/**
 * VFS 版本保留的候选挑选算法（纯段）。
 *
 * IO 编排（读 entry head / 存活锚点引用集 / 全量路径版本行、分批删除）在
 * `domain/manager/maintenance/version-cleanup`；本模块零 IO。
 *
 * @module domain/component/vfs/version-retention
 */

/**
 * 按路径分组算出「超限的无引用版本」：候选 = 非当前 ∧ 未被存活锚点引用；
 * 每路径保留最近 limit 份候选，更旧的删（version 升序取最旧）。
 * 输入行已按 (path, version) 排序（listAllPathVersions 走 idx_vfs_revision_path）。
 *
 * nm-style: keep-public — 候选现算判据（非当前 ∧ 未被存活锚点引用 + 每路径保留最近 limit）是清理风险 4 双保险的第一道闸，本模块零 IO、判据独立于任务编排；唯一生产调用方 version-cleanup.manager 只消费 victim 集合，内联会把分桶与截断规则埋进任务主链。
 */
// nm-style: keep-local — 候选现算的独立算法段（风险 4 双保险的第一道闸：非当前 ∧ 未被存活锚点引用 + 每路径保留最近 limit），内联会把分桶与截断规则埋进任务主链。
export const VersionRetention = {
    /**
     * nm-style: keep-public — 候选现算判据（非当前 ∧ 未被存活锚点引用 + 每路径保留最近 limit）是清理风险 4 双保险的第一道闸，本模块零 IO、判据独立于任务编排；唯一生产调用方 version-cleanup.manager 只消费 victim 集合，内联会把分桶与截断规则埋进任务主链。
     */
    collectExcessVersions(rows: ReadonlyArray<{ path: string; version: number }>, currentVersions: ReadonlySet<number>, referencedVersions: ReadonlySet<number>, limit: number): number[] {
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
    },
} as const;
