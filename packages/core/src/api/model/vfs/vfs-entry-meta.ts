/**
 * 文件树条目的元信息与版本信息：`ls` / `tree` 的每一项，`stat` 的结果。
 *
 * 这里只有条目自己的事实（路径、种类、时间、版本、规则原文），不带任何为显示准备的东西：
 * 相对路径、显示名由调用方按自己的参照点算。
 *
 * @module api/model/vfs/vfs-entry-meta
 */

import type { VfsRevisionSource } from "@/internal/domain/model/vfs/vfs-revision.js";

/** 条目种类：文件或目录。 */
export type VfsEntryKind = "file" | "directory";

/** 一个条目的元信息。 */
export interface VfsEntryMeta {
    /** 绝对路径，全树唯一，就是条目的身份。 */
    readonly path: string;
    readonly kind: VfsEntryKind;
    readonly mtimeMs: number;
    /** 当前版本号（对应库里的 head_version）；目录恒为 0。 */
    readonly version: number;
    /** 条目上的工作区规则原文，没设过为 null。解释成显示文字是调用方的事。 */
    readonly ruleJson: string | null;
}

/** 一个版本的元信息，不含正文。 */
export interface VfsVersionMeta {
    readonly version: number;
    readonly mtimeMs: number;
    /** 谁改的：user 是用户/应用侧写入，agent 是智能体。 */
    readonly source: VfsRevisionSource;
    /** true 表示这一版是一次删除。 */
    readonly deleted: boolean;
    /** 正文 blob 指纹；墓碑与目录为 null（显示侧按相邻同内容合并时用）。 */
    readonly contentHash: string | null;
}

/** `stat(path, version?)` 的结果。 */
export interface VfsStat {
    readonly path: string;
    readonly kind: VfsEntryKind;
    /** `current` 那一版正文的大小（字符数）；目录为 null。 */
    readonly size: number | null;
    /** 不带版本号调 `stat` 时是当前版，带了版本号就是指定的那一版。 */
    readonly current: VfsVersionMeta;
    /** 这个路径现存的全部版本，按版本号升序。目录没有版本，是空数组。 */
    readonly versions: readonly VfsVersionMeta[];
    readonly ruleJson: string | null;
    /** 条目行是否存活（false 表示路径已删/已改名，只有历史版本、没有当前条目）。 */
    readonly live: boolean;
}
