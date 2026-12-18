/**
 * 文件树服务：把文件树管理器的方法原样交给应用层，自己不做编排、不持有状态。
 *
 * @module api/service/vfs/impl/vfs.service
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { VfsBatchMoveOutcome, VfsEntryMeta } from "@/api/model/vfs/vfs-entry-meta.js";
import type { VfsEntryNameValidation } from "@/api/model/vfs/vfs-entry-name.js";
import type { VfsGrepMatch, VfsGrepOptions, VfsReadResult } from "@/api/model/vfs/vfs-reading.js";
import type { VfsSaveResult } from "@/api/model/vfs/vfs-save.js";
import { VfsEntryNameValidator } from "@/internal/domain/component/vfs/vfs-entry-name.validator.js";
import type { VfsService } from "../port/vfs.port.js";

export class DefaultVfsService implements VfsService {
    private get vfsManager() {
        return CoreContainer.get("vfsManager");
    }

    ls(path: string): Promise<Result<VfsEntryMeta[], AppError>> {
        return this.vfsManager.ls(path);
    }

    tree(path: string): Promise<Result<VfsEntryMeta[], AppError>> {
        return this.vfsManager.tree(path);
    }

    read(path: string): Promise<Result<VfsReadResult, AppError>> {
        return this.vfsManager.read(path);
    }

    write(path: string, content: string): Promise<Result<void, AppError>> {
        return this.vfsManager.write(path, content);
    }

    save(path: string, content: string): Promise<Result<VfsSaveResult, AppError>> {
        return this.vfsManager.save(path, content);
    }

    edit(path: string, oldString: string, newString: string, options?: { replaceAll?: boolean }): Promise<Result<{ replacements: number }, AppError>> {
        return this.vfsManager.edit(path, oldString, newString, options);
    }

    mkdir(path: string): Promise<Result<void, AppError>> {
        return this.vfsManager.mkdir(path);
    }

    ensureDir(path: string): Promise<Result<void, AppError>> {
        return this.vfsManager.ensureDir(path);
    }

    rm(path: string, options?: { recursive?: boolean }): Promise<Result<void, AppError>> {
        return this.vfsManager.rm(path, options);
    }

    mv(from: string, to: string): Promise<Result<void, AppError>>;
    mv(paths: readonly string[], targetDir: string): Promise<Result<VfsBatchMoveOutcome, AppError>>;
    mv(from: string | readonly string[], to: string): Promise<Result<void | VfsBatchMoveOutcome, AppError>> {
        return typeof from === "string" ? this.vfsManager.mv(from, to) : this.vfsManager.mv(from, to);
    }

    cp(from: string, to: string): Promise<Result<void, AppError>> {
        return this.vfsManager.cp(from, to);
    }

    glob(pattern: string, options?: { cwd?: string }): Promise<Result<string[], AppError>> {
        return this.vfsManager.glob(pattern, options);
    }

    grep(pattern: string, options?: VfsGrepOptions): Promise<Result<VfsGrepMatch[], AppError>> {
        return this.vfsManager.grep(pattern, options);
    }

    validateEntryName(name: string): VfsEntryNameValidation {
        return VfsEntryNameValidator.validate(name);
    }
}
