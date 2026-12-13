/**
 * VFS 读取 / grep / 列取的入参出落数据契约（`@novel-master/core/model/vfs`）。
 *
 * 自原 `internal/domain/model/vfs/vfs-service.ts` 逐字搬出：能力接口
 * {@link VfsPort} 归位 `internal/domain/manager/vfs/vfs.manager.ts`（管理器层的
 * 原子能力接口），本文件只留不带 Promise 成员的纯数据。
 *
 * @module api/model/vfs/vfs-reading
 */

import type { VfsListOptions } from "@/internal/domain/model/vfs/vfs-options.js";

/** `VfsPort.list` 的端口级选项：在仓储共用的 {@link VfsListOptions} 之上扩展展示字段参照点。`relativeTo` 不进仓储——仓储端口与实现不读它。 */
export interface VfsListPortOptions extends VfsListOptions {
    /** 条目 `relativePath` 的参照点；缺省等于入参 `dir`（readdir 语义）。须为 `dir` 自身或其祖先。 */
    readonly relativeTo?: string;
}

/** Result of reading a single path. */
export interface VfsReadResult {
    readonly path: string;
    readonly content: string;
    readonly version: number;
    readonly mtimeMs: number;
}

/** A single grep match with line/column position. */
export interface VfsGrepMatch {
    readonly path: string;
    readonly line: number;
    readonly column: number;
    readonly excerpt: string;
}

/** pattern 解释方式：auto 先尝试正则，失败则退化为字面量。 */
type VfsGrepMatchMode = "auto" | "literal" | "regex";

/** `VfsPort.grep` 的入参选项。 */
export interface VfsGrepOptions {
    /** 仅搜索路径以此前缀开头的文件 */
    readonly pathPrefix?: string;
    /** 仅搜索路径匹配该 glob 的文件（如 **\/*.ts） */
    readonly pathGlob?: string;
    /** pattern 匹配模式；默认 auto */
    readonly matchMode?: VfsGrepMatchMode;
    /** 忽略大小写 */
    readonly caseInsensitive?: boolean;
    /** 为 true 时返回不匹配 pattern 的行 */
    readonly invert?: boolean;
    /** 命中行前后附带的上下文行数（写入 excerpt） */
    readonly contextLines?: number;
    /** 为 true 时每个文件至多返回一条命中 */
    readonly oneMatchPerFile?: boolean;
}
