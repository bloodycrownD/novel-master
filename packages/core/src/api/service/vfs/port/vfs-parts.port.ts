/**
 * VFS 零件服务 port（layer-exports-plan §3.2 vfs 行 H1 §4-94~99）：条目名校验、
 * 错误文案、保存基线、entry 操作、移动与 zip 规则的对外协议边界，方法体逐字
 * 转调 `domain` 零件本体——文案 i18n key、错误码、zip 规则不变。
 *
 * @module api/service/vfs/port/vfs-parts.port
 */

import type { VfsService } from "@/internal/domain/model/vfs/vfs-service.js";
import type { ZipArchiveCheckDepth } from "@/internal/domain/component/zip/vfs-zip-archive.js";
import type { VfsEntryNameValidation } from "@/internal/domain/component/vfs/validate-entry-name.js";
import type { CoreMessageDescriptor } from "@/api/common/i18n/keys.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";

/** 条目名校验结果与 zip 归档校验档位（类型随端口同居转出）。 */
export type { VfsEntryNameValidation, ZipArchiveCheckDepth };

/**
 * VFS 零件服务（无状态纯规则，单例经服务出口转出）。带 `vfs` 首参的成员
 * 保留首参形态（调用方手上已有树服务实例，参数原样透传）。
 */
export interface VfsPartsService {
    /** 条目名合法性校验（非法原因走 descriptor 文案，key 不变）。 */
    validateEntryName(name: string): VfsEntryNameValidation;

    /** 终端用户可见 VFS 错误文案 descriptor（i18n key 不变）。 */
    errorForUser(error: unknown): CoreMessageDescriptor;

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

    /** zip 导入/导出目录路径归一（空白→根、去尾斜杠、非法路径拦下）。 */
    resolveZipDirectoryPath(directoryPath?: string): Result<string, AppError<"VFS_INVALID_PATH">>;

    /** zip 默认名推导：路径末段（全树根 /projects 两层形态返回 null）。 */
    zipBaseNameFromPath(targetPath: string): string | null;

    /** zip 归档校验（magic 魔数 / complete EOCD 完整性，zip 规则在零件本体）。 */
    assertZipArchive(bytes: Uint8Array, depth: ZipArchiveCheckDepth): Result<void, AppError<"VFS_ZIP_INVALID_ARCHIVE">>;
}
