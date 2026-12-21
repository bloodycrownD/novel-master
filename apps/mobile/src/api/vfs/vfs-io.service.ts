/**
 * 文件树导入导出在手机端的服务：直接实现核心包的导入导出端口，五个方法逐个薄转发给
 * 核心包的 `vfsIoService` 行。挑字节、格式分派、覆盖确认与系统另存为留在调用方
 * hooks 与手机端系统文件服务里。
 *
 * @module api/vfs/vfs-io.service
 */
import type {AppError, Result} from '@novel-master/core/common';
import {
    EVENT_VFS_EXPORT_FINISHED,
    EVENT_VFS_EXPORT_STARTED,
    EVENT_VFS_IMPORT_FINISHED,
    EVENT_VFS_IMPORT_STARTED,
    type VfsTransferPayload,
} from '@novel-master/core/model/events';
import {Container} from '@/lib/container';
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import type {
    VfsExportedFiles,
    VfsImportFileEntry,
    VfsImportFilesOutcome,
    VfsImportOutcome,
    VfsIoService as CoreVfsIoService,
} from '@novel-master/core/service/vfs';

export class VfsIoService implements CoreVfsIoService {
    /** 进行中的导入导出数量：开始事件 +1、结束事件 -1。 */
    private active = 0;
    private readonly listeners = new Set<(active: number) => void>();

    constructor() {
        const bus = Container.get('eventBus');
        bus.subscribe<VfsTransferPayload>(EVENT_VFS_IMPORT_STARTED, () => this.count(1));
        bus.subscribe<VfsTransferPayload>(EVENT_VFS_EXPORT_STARTED, () => this.count(1));
        bus.subscribe<VfsTransferPayload>(EVENT_VFS_IMPORT_FINISHED, () => this.count(-1));
        bus.subscribe<VfsTransferPayload>(EVENT_VFS_EXPORT_FINISHED, () => this.count(-1));
    }

    private count(delta: number): void {
        this.active += delta;
        for (const listener of this.listeners) {
            listener(this.active);
        }
    }

    /** 订阅进行中的导入导出数量（0 = 空闲），每次变化都会通知；返回退订函数。 */
    subscribeTransfers(listener: (active: number) => void): () => void {
        this.listeners.add(listener);
        listener(this.active);
        return () => {
            this.listeners.delete(listener);
        };
    }

    private get vfsIoCoreService(): CoreRows['vfsIoService'] {
        return CoreServices.get('vfsIoService');
    }

    importZip(p: {bytes: Uint8Array; targetPath: string; overwriteConfirmed?: boolean}): Promise<Result<VfsImportOutcome, AppError>> {
        return this.vfsIoCoreService.importZip(p);
    }

    importCharacterCard(p: {bytes: Uint8Array; targetPath: string; overwriteConfirmed?: boolean}): Promise<Result<VfsImportOutcome, AppError>> {
        return this.vfsIoCoreService.importCharacterCard(p);
    }

    importFiles(p: {targetDir: string; entries: readonly VfsImportFileEntry[]; overwriteConfirmed: boolean}): Promise<Result<VfsImportFilesOutcome, AppError>> {
        return this.vfsIoCoreService.importFiles(p);
    }

    exportZip(p: {baseDirectory: string; paths: readonly string[]}): Promise<Result<Uint8Array, AppError>> {
        return this.vfsIoCoreService.exportZip(p);
    }

    exportFiles(p: {paths: readonly string[]}): Promise<Result<VfsExportedFiles, AppError>> {
        return this.vfsIoCoreService.exportFiles(p);
    }
}
