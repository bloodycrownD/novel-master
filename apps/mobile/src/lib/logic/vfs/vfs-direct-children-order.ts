/**
 * 无 workplace 宿主（全库模板页物理树、技能详情页 meta 域 VFS）的目录子项排序。
 * 有 workplace 的逻辑 scope 由 core `WorkplaceService.listDir` 直接返回排序结果，
 * 不再经本模块；这里只服务仍走 `vfs.list` 的分支。排序查询经形参注入（调用方 =
 * vfsList 服务行，查询走服务），本模块只做 dir/file 分组与按序取回的展示编排。
 */
import type {WorkplaceDirRule} from '@novel-master/core/model/workplace';
import type {CompiledSmartSortRule} from '@novel-master/core/model/smart-sort-rule';

/** 排序查询的注入形状（core WorkplaceOpsService 排序成员的本地结构化镜像）。 */
export type VfsOrphanSortOrder = {
    sortDirPaths(paths: readonly string[], dirRule: WorkplaceDirRule | null, opts?: {smartRules?: readonly CompiledSmartSortRule[]}): string[];
    sortFilesForDir(files: readonly {logicalPath: string; mtimeMs: number}[], dirRule: WorkplaceDirRule | null, opts?: {smartRules?: readonly CompiledSmartSortRule[]}): readonly {logicalPath: string}[];
};

export const VfsDirectChildrenOrder = {
    /**
   * Orphan 排序：目录按规则排在前、文件在后，各自交给注入的排序查询（smart 规则
   * 透传，缺省退化自然排序），返回按序排列的原条目。
   */
    // nm-style: keep-public — vfs-direct-children-order.test.ts 直接 import 断言 orphan 排序契约，测试锁名
    sortOrphanEntries<T extends {path: string; kind: 'dir' | 'file'}>(entries: readonly T[], dirRule: WorkplaceDirRule | null, order: VfsOrphanSortOrder, smartRules?: readonly CompiledSmartSortRule[]): T[] {
        const dirs: T[] = [];
        const files: T[] = [];
        for (const entry of entries) {
            (entry.kind === 'dir' ? dirs : files).push(entry);
        }
        const sortedDirs = order.sortDirPaths(dirs.map(entry => entry.path), dirRule, {smartRules});
        const sortedFiles = order.sortFilesForDir(files.map(entry => ({logicalPath: entry.path, mtimeMs: 0})), dirRule, {smartRules}).map(file => file.logicalPath);
        const byPath = new Map(entries.map(entry => [entry.path, entry]));
        // 排序器产出的路径必然来自输入 entries，取回不会落空。
        return [...sortedDirs, ...sortedFiles].map(path => byPath.get(path)!);
    },
} as const;
