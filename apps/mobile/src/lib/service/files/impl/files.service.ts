/**
 * 文件服务的实现：供其它层做程序化文件操作（文件编辑器保存）与模板同步。
 * 文件树读写一律经 `apps/mobile/src/api/vfs` 的 VfsService，保存经它的
 * save(path, content) 落盘并按内容变化记 user 版本。调用方只经这一个服务互引，
 * 不直引仓储实现。端口面见 `../port/files.port.ts`。
 */
import {type AppError, Result} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import {CoreServices} from '@novel-master/core/registry';
import type {FilesService as FilesPort} from '../port/files.port';

export class FilesService implements FilesPort {
    private get templateService() { return CoreServices.get('templateService'); }
    private get vfsService() { return Container.get('vfsService'); }

    // nm-style: keep-public — 保存唯一出口：经 vfsService.save 落盘并记 user 版本（FileEditorScreen 消费）
    /** 保存文件：经文件树服务 save(path, content)；批注 chip 由订阅链自刷新，保存不再驱动投影。 */
    async saveFile(p: {sessionId?: string; path: string; content: string}): Promise<Result<void, AppError>> {
        const saved = await this.vfsService.save(p.path, p.content);
        if (!saved.ok) {
            return Result.err(saved.error);
        }
        return Result.ok(undefined);
    }

    // nm-style: keep-public — 模板同步两口的手机端出口（useVfsTemplateSync 消费），同参委托 sessions 服务
    /** 会话工作区拉取项目模板：镜像 sessions 条目的 pullSessionTemplate。 */
    sessionTemplatePull(sessionId: string): Promise<Result<void, AppError>> {
        return this.templateService.pullSessionTemplate(sessionId);
    }

    /** 会话工作区推回项目模板：镜像 sessions 条目的 pushSessionTemplate。 */
    sessionTemplatePush(sessionId: string): Promise<Result<void, AppError>> {
        return this.templateService.pushSessionTemplate(sessionId);
    }
}
