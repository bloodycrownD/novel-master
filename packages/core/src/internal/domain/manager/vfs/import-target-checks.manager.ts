/**
 * 导入目标目录的只读断言（要走 repo IO，放 manager 层；纯路径校验在
 * component/vfs/import-target-context.ts）。card 与 zip 两条导入链共享。
 *
 * @module domain/manager/vfs/import-target-checks
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";

export const ImportTargetChecks = {
    /**
   * 断言导入目标路径不是文件（repo.findByPath 的业务错误原形透传）。目标行存在
   * 且 entryKind 为 file 时，按调用方传入的错误构造回调报错——错误码与文案两端
   * 不同（zip: VFS_ZIP_INVALID_PATH；card: VFS_CHARACTER_CARD_INVALID_PATH），
   * 本函数不硬编码。
   */
    async assertDirectoryPathNotFile(repo: VfsEntryRepository, directoryPath: string, fileError: (directoryPath: string) => AppError): Promise<Result<void, AppError>> {
        const existing = await repo.findByPath(directoryPath);
        if (!existing.ok) return Result.err(existing.error);
        if (existing.value != null && existing.value.entryKind === "file") {
            return Result.err(fileError(directoryPath));
        }
        return Result.ok(undefined);
    },
} as const;
