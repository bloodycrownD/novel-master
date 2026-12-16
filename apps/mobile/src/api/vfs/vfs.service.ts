/**
 * 文件树在手机端的服务：直接实现核心包的文件树端口，十三个方法逐个薄转发给核心包的文件树服务。
 * 走会话通道的新建与删除、改名和批量移动时的规则迁移，在 `lib/service/vfs` 的条目服务里编排。
 *
 * @module api/vfs/vfs.service
 */
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import type {AppError, Result} from '@novel-master/core/common';
import type {VfsEntryMeta, VfsEntryNameValidation} from '@novel-master/core/model/vfs';
import type {VfsGrepMatch, VfsGrepOptions, VfsReadResult, VfsService as CoreVfsPort} from '@novel-master/core/service/vfs';

export class VfsService implements CoreVfsPort {
    private get VfsCoreService(): CoreRows['vfsService'] {
        return CoreServices.get('vfsService');
    }

    ls(path: string): Promise<Result<VfsEntryMeta[], AppError>> {
        return this.VfsCoreService.ls(path);
    }

    tree(path: string): Promise<Result<VfsEntryMeta[], AppError>> {
        return this.VfsCoreService.tree(path);
    }

    read(path: string): Promise<Result<VfsReadResult, AppError>> {
        return this.VfsCoreService.read(path);
    }

    write(path: string, content: string): Promise<Result<void, AppError>> {
        return this.VfsCoreService.write(path, content);
    }

    edit(path: string, oldString: string, newString: string, options?: {replaceAll?: boolean}): Promise<Result<{replacements: number}, AppError>> {
        return this.VfsCoreService.edit(path, oldString, newString, options);
    }

    mkdir(path: string): Promise<Result<void, AppError>> {
        return this.VfsCoreService.mkdir(path);
    }

    ensureDir(path: string): Promise<Result<void, AppError>> {
        return this.VfsCoreService.ensureDir(path);
    }

    rm(path: string, options?: {recursive?: boolean}): Promise<Result<void, AppError>> {
        return this.VfsCoreService.rm(path, options);
    }

    mv(from: string, to: string): Promise<Result<void, AppError>> {
        return this.VfsCoreService.mv(from, to);
    }

    cp(from: string, to: string): Promise<Result<void, AppError>> {
        return this.VfsCoreService.cp(from, to);
    }

    glob(pattern: string, options?: {cwd?: string}): Promise<Result<string[], AppError>> {
        return this.VfsCoreService.glob(pattern, options);
    }

    grep(pattern: string, options?: VfsGrepOptions): Promise<Result<VfsGrepMatch[], AppError>> {
        return this.VfsCoreService.grep(pattern, options);
    }

    validateEntryName(name: string): VfsEntryNameValidation {
        return this.VfsCoreService.validateEntryName(name);
    }
}
