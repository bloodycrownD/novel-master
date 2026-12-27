/**
 * 文件树条目的元信息与版本信息：`ls` / `tree` 的每一项，`stat` 的结果。
 *
 * 这里只有条目自己的事实（路径、种类、时间、版本、规则），不带任何为显示准备的东西：
 * 相对路径、显示名由调用方按自己的参照点算。
 *
 * @module api/model/vfs/vfs-entry-meta
 */

import type { VfsRevisionSource } from "@/internal/domain/model/vfs/vfs-revision.js";
import type { FillPolicy, InclusionMode, SortField, SortOrder } from "@/api/model/workplace/workplace.js";

/** 条目种类：文件或目录。 */
export type VfsEntryKind = "file" | "directory";

/**
 * 条目上的规则：目录规则和文件规则两种，靠 kind 区分。路径在元信息上，这里不重复。
 * 没设过规则的条目读出来就是默认值（目录：启用、按名字升序、取尾 1000、只显示标题头；文件：自动纳入）。
 */
export type VfsEntryRule =
    | {
          readonly kind: "directory";
          readonly enabled: boolean;
          readonly sortField: SortField;
          readonly sortOrder: SortOrder;
          readonly headCount: number;
          readonly tailCount: number;
          readonly fillPolicy: FillPolicy;
      }
    | {
          readonly kind: "file";
          readonly inclusionMode: InclusionMode;
      };

/** 一个条目的元信息。 */
export interface VfsEntryMeta {
    /** 绝对路径，全树唯一，就是条目的身份。 */
    readonly path: string;
    readonly kind: VfsEntryKind;
    readonly mtimeMs: number;
    /** 当前版本号（对应库里的 head_version；UUID 字符串或存量整数，无版本为 null）。 */
    readonly version: string | null;
    /** 条目上的规则。解释成显示文字是调用方的事。 */
    readonly rule: VfsEntryRule;
}

/** 批量移动的结果：移成功几条、跳过几条（目标里已有同名条目或源不存在）。 */
export interface VfsBatchMoveOutcome {
    readonly moved: number;
    readonly skipped: number;
    /** 移成功的那些条目的原路径，顺序和入参一致。 */
    readonly movedPaths: readonly string[];
}

/** 改元信息时可以给的字段：给了的覆盖，没给的不动。种类和路径不由这里改。 */
export type VfsEntryMetaChanges = {
    readonly mtimeMs?: number;
    readonly version?: string | null;
    readonly rule?: VfsEntryRule;
};

/** 一个版本的元信息，不含正文。 */
export interface VfsVersionMeta {
    /** 版本号（UUID 字符串或存量整数；NULL = 无版本占位）。 */
    readonly version: string | null;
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
    /** 这个路径现存的全部版本，按创建序（行号）排列。目录没有版本，是空数组。 */
    readonly versions: readonly VfsVersionMeta[];
    readonly rule: VfsEntryRule;
    /** 条目行是否存活（false 表示路径已删/已改名，只有历史版本、没有当前条目）。 */
    readonly live: boolean;
}
