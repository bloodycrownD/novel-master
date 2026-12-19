/**
 * 文件树在手机端的服务：直接实现核心包的文件树端口，方法逐个薄转发给核心包的文件树服务。
 * 手机端所有文件树访问（读、写、保存、改、删、移动、复制、搜索）都经过这里，会话内外同一入口；
 * 用户保存文件走 `save`（内容变化时记一个来源为 user 的版本）。
 *
 * @module api/vfs/vfs.service
 */
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import type {AppError, Result} from '@novel-master/core/common';
import type {VfsBatchMoveOutcome, VfsEntryMeta, VfsEntryNameValidation, VfsSaveResult} from '@novel-master/core/model/vfs';
import type {VfsGrepMatch, VfsGrepOptions, VfsReadResult, VfsService as CoreVfsPort} from '@novel-master/core/service/vfs';

export class VfsService implements CoreVfsPort {
    private get vfsCoreService(): CoreRows['vfsService'] {
        return CoreServices.get('vfsService');
    }

    ls(path: string): Promise<Result<VfsEntryMeta[], AppError>> {
        return this.vfsCoreService.ls(path);
    }

    tree(path: string): Promise<Result<VfsEntryMeta[], AppError>> {
        return this.vfsCoreService.tree(path);
    }

    read(path: string): Promise<Result<VfsReadResult, AppError>> {
        return this.vfsCoreService.read(path);
    }

    write(path: string, content: string): Promise<Result<void, AppError>> {
        return this.vfsCoreService.write(path, content);
    }

    save(path: string, content: string): Promise<Result<VfsSaveResult, AppError>> {
        return this.vfsCoreService.save(path, content);
    }

    edit(path: string, oldString: string, newString: string, options?: {replaceAll?: boolean}): Promise<Result<{replacements: number}, AppError>> {
        return this.vfsCoreService.edit(path, oldString, newString, options);
    }

    mkdir(path: string): Promise<Result<void, AppError>> {
        return this.vfsCoreService.mkdir(path);
    }

    ensureDir(path: string): Promise<Result<void, AppError>> {
        return this.vfsCoreService.ensureDir(path);
    }

    rm(path: string, options?: {recursive?: boolean}): Promise<Result<void, AppError>> {
        return this.vfsCoreService.rm(path, options);
    }

    mv(from: string, to: string): Promise<Result<void, AppError>>;
    mv(paths: readonly string[], targetDir: string): Promise<Result<VfsBatchMoveOutcome, AppError>>;
    mv(from: string | readonly string[], to: string): Promise<Result<void | VfsBatchMoveOutcome, AppError>> {
        return typeof from === 'string' ? this.vfsCoreService.mv(from, to) : this.vfsCoreService.mv(from, to);
    }

    cp(from: string, to: string): Promise<Result<void, AppError>> {
        return this.vfsCoreService.cp(from, to);
    }

    glob(pattern: string, options?: {cwd?: string}): Promise<Result<string[], AppError>> {
        return this.vfsCoreService.glob(pattern, options);
    }

    grep(pattern: string, options?: VfsGrepOptions): Promise<Result<VfsGrepMatch[], AppError>> {
        return this.vfsCoreService.grep(pattern, options);
    }

    validateEntryName(name: string): VfsEntryNameValidation {
        return this.vfsCoreService.validateEntryName(name);
    }
}
