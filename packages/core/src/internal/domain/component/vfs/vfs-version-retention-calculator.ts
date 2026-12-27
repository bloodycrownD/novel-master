/**
 * VFS 版本保留的候选挑选算法（纯段）。
 *
 * IO 编排（读 entry head / 会话截断上限 / 全量路径版本行、分批删除）在
 * `domain/manager/maintenance/version-cleanup`；本模块零 IO。
 *
 * 版本号在 `(path, version)` 复合主键下可跨路径重复，因此当前版本按
 * 「路径 + 版本号」成对匹配；输入行已按 (path, 创建序 rowid) 排序。
 *
 * @module domain/component/vfs/vfs-version-retention-calculator
 */

import { Path } from "@/api/common/util/path.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import type { MessageSnapshotCeiling } from "@/internal/domain/repository/message/port/message.port.js";
import type { VfsRevisionPathVersionPair } from "@/internal/domain/repository/vfs/port/vfs-revision.port.js";

function pairKey(row: VfsRevisionPathVersionPair): string {
    return `${row.path}\u0000${row.version}`;
}

function sessionKey(projectId: string, sessionId: string): string {
    return `${projectId}\u0000${sessionId}`;
}

/**
 * 按路径分组算出可删版本：
 * - 路径在会话工作区下且该会话有截断上限：非当前版本，且同一文件存在比它新、不晚于上限的版本；
 * - 其余路径（模板、技能、无快照会话）：非当前版本按创建序每路径保留最近 limit 个。
 */
// nm-style: keep-public — 候选现算判据独立于任务编排，version-cleanup.manager 只消费 victim 集合；内联会把分桶与截断规则埋进任务主链。
export const VfsVersionRetentionCalculator = {
    // nm-style: keep-public — 同对象级判据说明：候选现算纯段，生产调用方 version-cleanup.manager 只消费返回值。
    collectExcessVersions(rows: ReadonlyArray<{ readonly path: string; readonly version: string }>, currentVersions: ReadonlyArray<VfsRevisionPathVersionPair>, ceilings: ReadonlyArray<MessageSnapshotCeiling>, limit: number): VfsRevisionPathVersionPair[] {
        const currentKeys = new Set(currentVersions.map(pairKey));
        const ceilingsBySession = new Map<string, string>();
        for (const item of ceilings) {
            if (item.ceiling.length > 0) {
                ceilingsBySession.set(sessionKey(item.projectId, item.sessionId), item.ceiling);
            }
        }
        const versionsByPath = new Map<string, VfsRevisionPathVersionPair[]>();
        for (const row of rows) {
            const pair: VfsRevisionPathVersionPair = { path: row.path, version: row.version };
            const bucket = versionsByPath.get(row.path);
            if (bucket == null) {
                versionsByPath.set(row.path, [pair]);
            } else {
                bucket.push(pair);
            }
        }
        const victims: VfsRevisionPathVersionPair[] = [];
        for (const [path, versions] of versionsByPath) {
            const context = VfsRoots.sessionContextOfPath(path);
            let ceiling: string | undefined;
            if (context != null) {
                const relative = Path.relative(VfsRoots.sessionWorkplace(context.projectId, context.sessionId), path);
                if (relative.ok && relative.value.length > 0) {
                    ceiling = ceilingsBySession.get(sessionKey(context.projectId, context.sessionId));
                }
            }
            if (ceiling !== undefined) {
                let newestAtOrBeforeCeiling: string | null = null;
                for (const version of versions) {
                    if (version.version <= ceiling && (newestAtOrBeforeCeiling == null || version.version > newestAtOrBeforeCeiling)) {
                        newestAtOrBeforeCeiling = version.version;
                    }
                }
                if (newestAtOrBeforeCeiling != null) {
                    for (const version of versions) {
                        if (!currentKeys.has(pairKey(version)) && version.version < newestAtOrBeforeCeiling) {
                            victims.push(version);
                        }
                    }
                }
                continue;
            }
            const candidates = versions.filter((version) => !currentKeys.has(pairKey(version)));
            if (candidates.length > limit) {
                victims.push(...candidates.slice(0, candidates.length - limit));
            }
        }
        return victims;
    },
} as const;
