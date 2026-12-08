/**
 * 无 workplace 宿主（全库模板页物理树、技能详情页 meta 域 VFS）的目录子项排序。
 * 有 workplace 的逻辑 scope 由 core `WorkplaceService.listDir` 直接返回排序结果，
 * 不再经本模块；这里只服务仍走 `vfs.list` 的分支。
 */
import type {WorkplaceDirRule} from '@novel-master/core/model/workplace';
import type {CompiledSmartSortRule} from '@novel-master/core/model/smart-sort-rule';
import {WorkplaceOpsService} from '@novel-master/core/service/workplace';

export namespace VfsDirectChildrenOrder {
    /**
   * Orphan 排序：目录按规则排在前、文件在后，各自交给 core
   * `WorkplaceEval.sortDirPaths` / `sortFilesForDir`（smart 规则透传，缺省退化
   * 自然排序），返回按序排列的原条目。
   */
    // nm-style: keep-public — vfs-direct-children-order.test.ts 直接 import 断言 orphan 排序契约，测试锁名
    export function sortOrphanEntries<T extends {path: string; kind: 'dir' | 'file'}>(entries: readonly T[], dirRule: WorkplaceDirRule | null, smartRules?: readonly CompiledSmartSortRule[]): T[] {
        const dirs: T[] = [];
        const files: T[] = [];
        for (const entry of entries) {
            (entry.kind === 'dir' ? dirs : files).push(entry);
        }
        const sortedDirs = WorkplaceOpsService.sortDirPaths(dirs.map(entry => entry.path), dirRule, {smartRules});
        const sortedFiles = WorkplaceOpsService.sortFilesForDir(files.map(entry => ({logicalPath: entry.path, mtimeMs: 0})), dirRule, {smartRules}).map(file => file.logicalPath);
        const byPath = new Map(entries.map(entry => [entry.path, entry]));
        // 排序器产出的路径必然来自输入 entries，取回不会落空。
        return [...sortedDirs, ...sortedFiles].map(path => byPath.get(path)!);
    }
}
