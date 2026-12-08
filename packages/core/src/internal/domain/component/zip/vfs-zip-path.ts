/**
 * Maps ZIP entry names to VFS logical paths and back（含子树相对路径）。
 *
 * @module domain/component/zip/vfs-zip-path
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { Path } from "@/api/common/path.js";

/** ZIP entry 路径映射的失败载荷（含目标目录 → 逻辑路径透传的 `VFS_INVALID_PATH`）。 */
type VfsZipPathError = AppError<"VFS_ZIP_INVALID_PATH" | "VFS_INVALID_PATH">;

export const VfsZipPath = {
    /**
   * 规范化 ZIP 目标目录；缺省或空串 → `/`。目标目录非法走 `Result.err`（错误通道迁移四期：`throw r.error` 清零，决定权交给上层）。
   */
    resolveDirectoryPath(directoryPath?: string): Result<string, AppError<"VFS_INVALID_PATH">> {
        if (directoryPath == null || directoryPath.trim() === "") {
            return Result.ok("/");
        }
        return Path.normalize(directoryPath.trim());
    },

    /**
   * 从目标路径推导 ZIP 基名：子目录取末段、文件取文件名；根目录返回 null
   * （由调用方解析项目名兜底，见各端 exportVfsZip 的目录名/项目名规则）。
   *
   * nm-style: keep-public — 基名派生规则与同模块 entry 命名规则共同构成 ZIP 路径映射契约；唯一生产调用方 api/service/vfs 的 vfs-parts.service 是跨层转出口，派生规则不该拆进 service。
   */
    baseNameFromPath(targetPath: string): string | null {
        const normalized = targetPath.replace(/\/+$/, "");
        if (normalized === "" || normalized === "/") {
            return null;
        }
        const lastSegment = normalized.slice(normalized.lastIndexOf("/") + 1);
        return lastSegment === "" ? null : lastSegment;
    },

    /**
   * 将域内逻辑路径转为相对 `directoryPath` 的 ZIP entry（无 leading `/`）。
   * 目标目录自身返回空串（调用方应跳过）。
   */
    entryNameRelativeToDirectory(logical: string, directoryPath: string): Result<string, VfsZipPathError> {
        const dirResult = VfsZipPath.resolveDirectoryPath(directoryPath);
        if (!dirResult.ok) return Result.err(dirResult.error);
        const dir = dirResult.value;
        const resolved = Path.normalize(logical);
        if (!resolved.ok) return Result.err(resolved.error);
        const relative = Path.relative(dir, resolved.value);
        if (!relative.ok) {
            // 模型可见错误码：zip 越界统一按 VFS_ZIP_INVALID_PATH 透出（Path.relative
            // 报 VFS_INVALID_PATH，在此换回；format-vfs-error-for-llm 的映射不变）。
            return Result.err(new AppError("VFS_ZIP_INVALID_PATH", { detail: relative.error.message }));
        }
        return Result.ok(relative.value);
    },

    /**
   * 相对目标目录的目录 marker entry 名。
   *
   * nm-style: keep-local — 与 entryNameRelativeToDirectory 成对的目录变体（尾斜杠 + 拒绝目标目录自身），
   * 共同定义 ZIP entry 命名规则；service 单点消费，内联会把命名规则拆进 vfs-zip-io.manager。
   */
    directoryEntryNameRelativeToDirectory(logical: string, directoryPath: string): Result<string, VfsZipPathError> {
        const relative = VfsZipPath.entryNameRelativeToDirectory(logical, directoryPath);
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
        if (trimmed.length === 0) {
            return Result.err(new AppError("VFS_ZIP_INVALID_PATH", { detail: "empty ZIP entry name" }));
        }
        const dirResult = VfsZipPath.resolveDirectoryPath(directoryPath);
        if (!dirResult.ok) return Result.err(dirResult.error);
        return Path.normalize(dirResult.value === "/" ? `/${trimmed}` : `${dirResult.value}/${trimmed}`);
    },

    /**
   * 目录 marker entry → 相对 `directoryPath` 的逻辑目录路径。
   *
   * nm-style: keep-local — 与 logicalFromEntryRelativeToDirectory 成对的目录入口解析（去尾斜杠 + 空名守卫），
   * validator 单点消费；内联会把 ZIP entry 命名规则从 path 模块拆出去。
   */
    logicalFromDirectoryEntryRelativeToDirectory(entryName: string, directoryPath: string): Result<string, VfsZipPathError> {
        const withoutSlash = entryName.replace(/\\/g, "/").replace(/\/+$/, "");
        if (withoutSlash.length === 0) {
            return Result.err(new AppError("VFS_ZIP_INVALID_PATH", { detail: "empty ZIP directory entry name" }));
        }
        return VfsZipPath.logicalFromEntryRelativeToDirectory(withoutSlash, directoryPath);
    },
} as const;
