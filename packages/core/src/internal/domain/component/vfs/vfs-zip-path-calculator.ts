/**
 * Maps ZIP entry names to VFS logical paths and back（含子树相对路径）。
 *
 * @module internal/domain/component/vfs/vfs-zip-path-calculator
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { Path } from "@/api/common/path.js";

/** ZIP entry 路径映射的失败载荷（含目标目录 → 逻辑路径透传的 `VFS_INVALID_PATH`）。 */
type VfsZipPathError = AppError<"VFS_ZIP_INVALID_PATH" | "VFS_INVALID_PATH">;

export const VfsZipPathCalculator = {
    /**
   * 规范化 ZIP 目标目录；缺省或空串 → `/`。目标目录非法走 `Result.err`，决定权交给上层。
   */
    resolveDirectoryPath(directoryPath?: string): Result<string, AppError<"VFS_INVALID_PATH">> {
        return directoryPath == null || directoryPath.trim() === "" ? Result.ok("/") : Path.normalize(directoryPath.trim());
    },

    /**
   * 从目标路径推导 ZIP 基名：子目录取末段、文件取文件名；根目录返回 null
   * （由调用方解析项目名兜底，见各端 exportVfsZip 的目录名/项目名规则）。
   *
   * nm-style: keep-public — 基名派生规则与同模块 entry 命名规则共同构成 ZIP 路径映射契约；唯一生产调用方 api/service/vfs 的 vfs-parts.service 是跨层转出口，派生规则不该拆进 service。
   */
    baseNameFromPath(targetPath: string): string | null {
        const normalized = targetPath.replace(/\/+$/, "");
        const lastSegment = normalized.slice(normalized.lastIndexOf("/") + 1);
        return normalized === "" || lastSegment === "" ? null : lastSegment;
    },

    /**
   * 将域内逻辑路径转为相对 `directoryPath` 的 ZIP entry（无 leading `/`）。
   * 目标目录自身返回空串（调用方应跳过）。
   */
    entryNameRelativeToDirectory(logical: string, directoryPath: string): Result<string, VfsZipPathError> {
        const dirResult = VfsZipPathCalculator.resolveDirectoryPath(directoryPath);
        if (!dirResult.ok) return Result.err(dirResult.error);
        const dir = dirResult.value;
        const resolved = Path.normalize(logical);
        if (!resolved.ok) return Result.err(resolved.error);
        const relative = Path.relative(dir, resolved.value);
        return relative.ok
            ? Result.ok(relative.value)
            : Result.err(new AppError("VFS_ZIP_INVALID_PATH", { detail: relative.error.message }));
    },

    /**
   * 相对目标目录的目录 marker entry 名。
   *
   * nm-style: keep-local — 与 entryNameRelativeToDirectory 成对的目录变体（尾斜杠 + 拒绝目标目录自身），
   * 共同定义 ZIP entry 命名规则；service 单点消费，内联会把命名规则拆进 vfs-zip-io.manager。
   */
    directoryEntryNameRelativeToDirectory(logical: string, directoryPath: string): Result<string, VfsZipPathError> {
        const relative = VfsZipPathCalculator.entryNameRelativeToDirectory(logical, directoryPath);
        if (!relative.ok) return relative;
        if (relative.value.length === 0) {
            return Result.err(new AppError("VFS_ZIP_INVALID_PATH", { detail: "cannot export target directory itself as a ZIP directory entry" }));
        }
        return Result.ok(`${relative.value}/`);
    },

    /**
   * 将相对目标目录的 ZIP entry 拼成域内逻辑路径。
   */
    logicalFromEntryRelativeToDirectory(entryName: string, directoryPath: string): Result<string, VfsZipPathError> {
        const trimmed = entryName.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
        // nm-style: keep-branch — 空 ZIP entry 名守卫（存量），本轮只改名。
        if (trimmed.length === 0) {
            return Result.err(new AppError("VFS_ZIP_INVALID_PATH", { detail: "empty ZIP entry name" }));
        }
        const dirResult = VfsZipPathCalculator.resolveDirectoryPath(directoryPath);
        return dirResult.ok
            ? Path.normalize(dirResult.value === "/" ? `/${trimmed}` : `${dirResult.value}/${trimmed}`)
            : Result.err(dirResult.error);
    },

    /**
   * 目录 marker entry → 相对 `directoryPath` 的逻辑目录路径。
   *
   * nm-style: keep-local — 与 logicalFromEntryRelativeToDirectory 成对的目录入口解析（去尾斜杠 + 空名守卫），
   * validator 单点消费；内联会把 ZIP entry 命名规则从 path 模块拆出去。
   */
    logicalFromDirectoryEntryRelativeToDirectory(entryName: string, directoryPath: string): Result<string, VfsZipPathError> {
        const withoutSlash = entryName.replace(/\\/g, "/").replace(/\/+$/, "");
        return withoutSlash.length === 0
            ? Result.err(new AppError("VFS_ZIP_INVALID_PATH", { detail: "empty ZIP directory entry name" }))
            : VfsZipPathCalculator.logicalFromEntryRelativeToDirectory(withoutSlash, directoryPath);
    },
} as const;
