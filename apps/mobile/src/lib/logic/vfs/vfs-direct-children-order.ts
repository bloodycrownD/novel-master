/**
 * 无 workplace 宿主（全库模板页物理树、技能详情页 meta 域 VFS）的目录子项排序。
 * 有 workplace 的 scope 由 vfsList 服务行 evaluate 后从规则视图推导，不经本模块；
 * 这里只服务仍走 `VfsService.ls` 的分支：dir/file 分组后交给 core `WorkplaceEval`
 * 的纯排序函数（无规则记录即默认规则，dirRule 传 null）。
 */
import {WorkplaceEval} from '@novel-master/core/common';

export const VfsDirectChildrenOrder = {
    /**
     * Orphan 排序：目录按默认规则排在前、文件在后，各自交给 core 纯排序函数，
     * 返回按序排列的原条目。
     */
    // nm-style: keep-public — vfs-direct-children-order.test.ts 直接 import 断言 orphan 排序契约，测试锁名
    sortOrphanEntries<T extends {path: string; kind: 'dir' | 'file'}>(entries: readonly T[]): T[] {
        const dirs: T[] = [];
        const files: T[] = [];
        for (const entry of entries) {
            (entry.kind === 'dir' ? dirs : files).push(entry);
        }
        const sortedDirs = WorkplaceEval.sortDirPaths(dirs.map(entry => entry.path), null);
        const sortedFiles = WorkplaceEval.sortFilesForDir(files.map(entry => ({logicalPath: entry.path, mtimeMs: 0})), null).map(file => file.logicalPath);
        const byPath = new Map(entries.map(entry => [entry.path, entry]));
        // 排序器产出的路径必然来自输入 entries，取回不会落空。
        return [...sortedDirs, ...sortedFiles].map(path => byPath.get(path)!);
    },
} as const;
