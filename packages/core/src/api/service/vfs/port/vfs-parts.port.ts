/**
 * VFS 零件服务 port（layer-exports-plan §3.2 vfs 行 H1 §4-94~99）：保存基线、
 * entry 操作与移动的对外协议边界，方法体逐字转调 `domain` 零件本体——错误码
 * 不变。条目名校验 / 错误文案 / zip 路径 / zip 归档纯零件成员已改
 * `@novel-master/core/common` 直接导出（EntryNameValidator / VfsErrorForUser /
 * VfsZipPath / VfsZipArchive），不再占端口成员。
 *
 * @module api/service/vfs/port/vfs-parts.port
 */

import type { VfsService } from "@/internal/domain/model/vfs/vfs-service.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";

/**
 * VFS 零件服务（无状态纯规则，单例经服务出口转出）。带 `vfs` 首参的成员
 * 保留首参形态（调用方手上已有树服务实例，参数原样透传）。
 */
export interface VfsPartsService {
    /** 读用户 VFS 保存基线（`write` 保存前的 external-drift 判定输入）。 */
    readUserVfsSaveBaseline(vfs: VfsService, path: string): Promise<Result<string | null, AppError>>;

    /** 条目移动（file/dir 判定、占位冲突规则全在零件本体）。 */
    moveEntry(vfs: VfsService, from: string, to: string): Promise<Result<void, AppError>>;

    /** 新建文件（零件内 throw 的业务错原样上抛，边界收口在调用方）。 */
    createEntryFile(vfs: VfsService, path: string, content?: string): Promise<void>;

    /** 新建目录（同 createEntryFile 的错误通道）。 */
    createEntryDirectory(vfs: VfsService, dirPath: string): Promise<void>;

    /** 删除条目（recursive / cleanupRules 选项原样透传）。 */
    deleteEntry(vfs: VfsService, path: string, options?: { recursive?: boolean; cleanupRules?: boolean }): Promise<void>;
}
