/**
 * Default VFS application service facade（应用侧 8 方法的门面，转调 {@link VfsManager}）。
 *
 * 实现整体沉没 manager/vfs/vfs.manager.ts（全 14 方法）；门面只保留应用在调的
 * list / relativePath / mkdir / read / write / delete / renamePath / renamePrefix 八个方法，方法体只剩转调管理器。
 * replace / glob / grep / findContentSize / resetHeadToVersion / hardDelete 仅内部消费（component / repo /
 * manager 调用），由装配链直接注入 manager 实例，不再过门面。
 *
 * @module service/vfs/impl/vfs.service
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { VfsListEntry, VfsReadResult, VfsListServiceOptions } from "@/internal/domain/model/vfs/vfs-service.js";
import { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";

/**
 * VFS application facade delegating persistence to {@link VfsManager}
 * （入参与 {@link VfsManager} 同签名；构造入参收管理器——服务层不碰存储守卫：
 * 仓储类型不进服务面，装配/测试先造 {@link VfsManager} 再交本门面包一层）。
 */
export class DefaultVfsService {
    private readonly manager: VfsManager;

    constructor(manager: VfsManager) {
        this.manager = manager;
    }

    list(dir: string, options?: VfsListServiceOptions): Promise<Result<VfsListEntry[], AppError>> {
        return this.manager.list(dir, options);
    }

    relativePath(path: string, base: string): Result<string, AppError> {
        return this.manager.relativePath(path, base);
    }

    mkdir(path: string): Promise<Result<void, AppError>> {
        return this.manager.mkdir(path);
    }

    read(path: string): Promise<Result<VfsReadResult, AppError>> {
        return this.manager.read(path);
    }

    write(path: string, content: string): Promise<Result<{ version: number }, AppError>> {
        return this.manager.write(path, content);
    }

    delete(path: string, options?: { recursive?: boolean }): Promise<Result<void, AppError>> {
        return this.manager.delete(path, options);
    }

    renamePath(from: string, _to: string, _options?: { overwrite?: boolean }): Promise<Result<void, AppError>> {
        return this.manager.renamePath(from, _to, _options);
    }

    renamePrefix(oldDir: string, _newDir: string): Promise<Result<void, AppError>> {
        return this.manager.renamePrefix(oldDir, _newDir);
    }
}
