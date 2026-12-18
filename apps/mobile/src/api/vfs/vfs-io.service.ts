/**
 * 文件树导入导出在手机端的服务：直接实现核心包的导入导出端口，五个方法逐个薄转发给
 * 核心包的 `vfsIoService` 行。挑字节、格式分派、覆盖确认与系统另存为留在调用方
 * hooks 与手机端系统文件服务里。
 *
 * @module api/vfs/vfs-io.service
 */
import type {AppError, Result} from '@novel-master/core/common';
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import type {
    VfsExportedFiles,
    VfsImportFileEntry,
    VfsImportFilesOutcome,
    VfsImportOutcome,
    VfsIoService as CoreVfsIoService,
} from '@novel-master/core/service/vfs';

export class VfsIoService implements CoreVfsIoService {
    private get VfsIoCoreService(): CoreRows['vfsIoService'] {
        return CoreServices.get('vfsIoService');
    }

    importZip(p: {bytes: Uint8Array; targetPath: string; overwriteConfirmed?: boolean}): Promise<Result<VfsImportOutcome, AppError>> {
        return this.VfsIoCoreService.importZip(p);
    }

    importCharacterCard(p: {bytes: Uint8Array; targetPath: string; overwriteConfirmed?: boolean}): Promise<Result<VfsImportOutcome, AppError>> {
        return this.VfsIoCoreService.importCharacterCard(p);
    }

    importFiles(p: {targetDir: string; entries: readonly VfsImportFileEntry[]; overwriteConfirmed: boolean}): Promise<Result<VfsImportFilesOutcome, AppError>> {
        return this.VfsIoCoreService.importFiles(p);
    }

    exportZip(p: {baseDirectory: string; paths: readonly string[]}): Promise<Result<Uint8Array, AppError>> {
        return this.VfsIoCoreService.exportZip(p);
    }

    exportFiles(p: {paths: readonly string[]}): Promise<Result<VfsExportedFiles, AppError>> {
        return this.VfsIoCoreService.exportFiles(p);
    }
}
