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
import type { MessageSnapshotCut } from "@/internal/domain/repository/message/port/message.port.js";
import type { VfsRevisionPathVersionPair } from "@/internal/domain/repository/vfs/port/vfs-revision.port.js";

function pairKey(row: VfsRevisionPathVersionPair): string {
    return `${row.path}\u0000${row.version}`;
}

function sessionKey(projectId: string, sessionId: string): string {
    return `${projectId}\u0000${sessionId}`;
}

/** 路径所属会话工作区的全部非空截断点（升序）；不在会话工作区下，或该会话没有非空截断点时返回 undefined。 */
function sessionCutsOf(path: string, cutsBySession: ReadonlyMap<string, string[]>): string[] | undefined {
    const context = VfsRoots.sessionContextOfPath(path);
    if (context == null) {
        return undefined;
    }
    const relative = Path.relative(VfsRoots.sessionWorkplace(context.projectId, context.sessionId), path);
    if (!relative.ok || relative.value.length === 0) {
        return undefined;
    }
    const cuts = cutsBySession.get(sessionKey(context.projectId, context.sessionId));
    return cuts == null ? undefined : [...cuts].sort();
}

/** 每个截断点各取「不晚于它的最新一版」；版本与截断点都升序，双指针扫一遍。 */
function keptVersions(versions: ReadonlyArray<VfsRevisionPathVersionPair>, sortedCuts: ReadonlyArray<string>): string[] {
    const sorted = [...versions].sort((left, right) => (left.version < right.version ? -1 : left.version > right.version ? 1 : 0));
    const kept: string[] = [];
    let index = 0;
    for (const cut of sortedCuts) {
        while (index < sorted.length && sorted[index]!.version <= cut) {
            index += 1;
        }
        const latest = index > 0 ? sorted[index - 1]!.version : null;
        if (latest != null && kept[kept.length - 1] !== latest) {
            kept.push(latest);
        }
    }
    return kept;
}

/**
 * 按路径分组算出可删版本：
 * - 路径在会话工作区下且该会话有非空截断点：每个截断点各留「不晚于它的最新一版」，再加当前版本，其余可删；
 * - 其余路径（模板、技能、没有非空快照的会话）：非当前版本按创建序每路径保留最近 limit 个。
 */
// nm-style: keep-public — 候选现算判据独立于任务编排，version-cleanup.manager 只消费 victim 集合；内联会把分桶与截断规则埋进任务主链。
export const VfsVersionRetentionCalculator = {
    // nm-style: keep-public — 同对象级判据说明：候选现算纯段，生产调用方 version-cleanup.manager 只消费返回值。
    collectExcessVersions(rows: ReadonlyArray<{ readonly path: string; readonly version: string }>, currentVersions: ReadonlyArray<VfsRevisionPathVersionPair>, cuts: ReadonlyArray<MessageSnapshotCut>, limit: number): VfsRevisionPathVersionPair[] {
        const currentKeys = new Set(currentVersions.map(pairKey));
        const cutsBySession = new Map<string, string[]>();
        for (const item of cuts) {
            const key = sessionKey(item.projectId, item.sessionId);
            const bucket = cutsBySession.get(key);
            if (bucket == null) {
                cutsBySession.set(key, [item.cut]);
            } else {
                bucket.push(item.cut);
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
            const sessionCuts = sessionCutsOf(path, cutsBySession);
            if (sessionCuts !== undefined) {
                const kept = new Set(keptVersions(versions, sessionCuts));
                for (const version of versions) {
                    if (!kept.has(version.version) && !currentKeys.has(pairKey(version))) {
                        victims.push(version);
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
