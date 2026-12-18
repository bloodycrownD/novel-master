/**
 * @module api/service/vfs/port/vfs.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { VfsBatchMoveOutcome, VfsEntryMeta } from "@/api/model/vfs/vfs-entry-meta.js";
import type { VfsEntryNameValidation } from "@/api/model/vfs/vfs-entry-name.js";
import type { VfsGrepMatch, VfsGrepOptions, VfsReadResult } from "@/api/model/vfs/vfs-reading.js";
import type { VfsSaveResult } from "@/api/model/vfs/vfs-save.js";

/** 文件树服务：应用面对一棵文件树的入口。文件操作与文件树管理器一一对应；另带一个不碰条目的辅助口（条目名校验）。 */
export interface VfsService {
    ls(path: string): Promise<Result<VfsEntryMeta[], AppError>>;
    tree(path: string): Promise<Result<VfsEntryMeta[], AppError>>;
    read(path: string): Promise<Result<VfsReadResult, AppError>>;
    write(path: string, content: string): Promise<Result<void, AppError>>;
    /** 用户保存文件：内容与当前相同不写不记版本；不同则写文件并记一个来源为 user 的版本。 */
    save(path: string, content: string): Promise<Result<VfsSaveResult, AppError>>;
    edit(path: string, oldString: string, newString: string, options?: { replaceAll?: boolean }): Promise<Result<{ replacements: number }, AppError>>;
    mkdir(path: string): Promise<Result<void, AppError>>;
    ensureDir(path: string): Promise<Result<void, AppError>>;
    rm(path: string, options?: { recursive?: boolean }): Promise<Result<void, AppError>>;
    /** 移动一个条目到目标路径。 */
    mv(from: string, to: string): Promise<Result<void, AppError>>;
    /** 把一批条目移进目标目录；目标里已有同名条目或源不存在的计入 skipped，其它失败整批回滚。 */
    mv(paths: readonly string[], targetDir: string): Promise<Result<VfsBatchMoveOutcome, AppError>>;
    cp(from: string, to: string): Promise<Result<void, AppError>>;
    glob(pattern: string, options?: { cwd?: string }): Promise<Result<string[], AppError>>;
    grep(pattern: string, options?: VfsGrepOptions): Promise<Result<VfsGrepMatch[], AppError>>;
    validateEntryName(name: string): VfsEntryNameValidation;
}
