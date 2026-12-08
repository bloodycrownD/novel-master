/**
 * VFS capability port and DTOs (domain contract for tools and service impl).
 *
 * @module domain/model/vfs/vfs-service.port
 *
 * @remarks
 * Implemented by the single tree service (`DefaultVfsService` / revision-aware
 * wrapper) in service layer. Builtin tools and external consumers depend on this
 * port only — not on `service/vfs`. Paths are absolute tree paths.
 */

import type { VfsEntryKind } from "./vfs-entry.js";
import type { VfsListEntry } from "@/api/model/vfs/vfs-list-entry.js";
import type { VfsContentSize } from "./vfs-content-size.js";
import type { VfsListOptions } from "./vfs-options.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";

export type { VfsEntryKind, VfsListEntry, VfsContentSize };

/**
 * `VfsService.list` 的服务级选项：在仓储共用的 {@link VfsListOptions} 之上扩展
 * 展示字段参照点。`relativeTo` 不进仓储——仓储端口与实现不读它。
 */
export interface VfsListServiceOptions extends VfsListOptions {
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

/** `VfsService.grep` 的入参选项。 */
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

/**
 * Virtual file system capability (read/write/list/glob/grep/delete/mkdir).
 *
 * 单树服务：入参即全树绝对路径（`/projects/{pid}/sessions/{sid}/workplace/…`）；
 * 智能体可见性过滤由 Step 8 的 FilteringVfsService 在本端口之上包一层。
 * 错误通道迁移四期：路径解析失败走返回值通道（`Result<T, AppError>`）；
 * 业务错（VFS_NOT_FOUND / VFS_IS_DIRECTORY / VFS_OPERATION_UNSUPPORTED 等）仍按边界抛出。
 */
export interface VfsService {
    list(dir: string, options?: VfsListServiceOptions): Promise<Result<VfsListEntry[], AppError>>;

    /**
   * `path` 相对 `base` 的展示用相对路径（同步纯方法，无 IO；`Path.relative` 的
   * 服务入口）。`path` 不在 `base` 之下报路径错误；`path === base` 返回空串。
   */
    relativePath(path: string, base: string): Result<string, AppError>;

    mkdir(path: string): Promise<Result<void, AppError>>;

    read(path: string): Promise<Result<VfsReadResult, AppError>>;

    /**
   * 按路径轻量探测文件 content 大小（不解正文）。
   *
   * @remarks 供读取侧降级闸门使用：超大文件不进 `read` 全文读取，避免后动
   * 历史毒数据（巨型角色卡导入产物）在组装/渲染链上触发原生 OOM。
   * 目录行 / 路径不存在等无法探测的情形返回 `null`，由调用方回退。
   */
    findContentSize(path: string): Promise<Result<VfsContentSize | null, AppError>>;

    write(path: string, content: string): Promise<Result<{ version: number }, AppError>>;

    replace(path: string, oldString: string, newString: string, options?: { replaceAll?: boolean }): Promise<Result<{ version: number; replacements: number }, AppError>>;

    glob(pattern: string, options?: { cwd?: string }): Promise<Result<string[], AppError>>;

    grep(pattern: string, options?: VfsGrepOptions): Promise<Result<VfsGrepMatch[], AppError>>;

    /**
   * 删除路径（文件单删，目录按 `recursive` 整树删）。
   *
   * @param options.cleanupRules 传入 `true` 时，规则清理（workplace 纳入/目录规则按
   *   被删路径前缀删，规则行与 VFS 行同一绝对路径坐标系——变更点 35 后无 scope 键）
   *   与本删除落在同一事务：一起提交或一起回滚。
   */
    delete(path: string, options?: { recursive?: boolean; cleanupRules?: boolean }): Promise<Result<void, AppError>>;

    /**
   * 失败补偿：将 live head 拨回指定 revision，不 append、不 bump。
   *
   * @remarks
   * revision 缺失或 `status='deleted'` 时明确抛错。
   * live entry 不存在时按该 revision 重建（含父目录），禁止走 `write` 注水。
   */
    resetHeadToVersion(path: string, version: number): Promise<Result<void, AppError>>;

    /**
   * 失败补偿：物理删除 entry（及约定子树），不 append `deleted` 墓碑 revision。
   */
    hardDelete(path: string, options?: { recursive?: boolean }): Promise<Result<void, AppError>>;

    /**
   * 单文件重命名/移动（单事务 UPDATE path + parent_path，版本行契约见变更点 15）。
   *
   * @remarks
   * 是 rename 还是目录内部移动由服务端实现根据路径前缀判断：
   * 同目录改名 = rename；跨目录移动 = rename + 路径前缀变更。
   * 底层统一走 `renameVfsEntry` 原语，entry_id 不变。
   *
   * @throws 目标路径已存在时抛 ALREADY_EXISTS（需调用方先校验或传 options.overwrite）
   * @throws 未接 revision 层的实现抛 unsupported
   */
    renamePath(from: string, to: string, options?: { overwrite?: boolean }): Promise<Result<void, AppError>>;

    /**
   * 目录前缀批量重命名（单事务 UPDATE 全部子路径的 path + parent_path，含目录行自身）。
   *
   * @remarks
   * 底层统一走 `renamePrefixInScope` 原语，范围含被改目录行自身与所有子孙。
   * 调用方保证 oldDir 和 newDir 归一化（无尾斜杠）。
   *
   * @throws 旧目录不存在时抛 NOT_FOUND
   * @throws 未接 revision 层的实现抛 unsupported
   */
    renamePrefix(oldDir: string, newDir: string): Promise<Result<void, AppError>>;
}
