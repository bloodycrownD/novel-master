/**
 * 文件服务的实现：供其它层做程序化文件操作（文件编辑器保存）与模板同步。
 * 文件树读写一律经 `apps/mobile/src/api/vfs` 的 VfsService，保存经它的
 * save(path, content) 落盘并按内容变化记 user 版本；会话文件保存成功后顺带
 * 刷新一次 Composer 状态条投影。调用方只经这一个服务互引，不直引仓储实现。
 * 端口面见 `../port/files.port.ts`。
 */
import {type AppError, Result} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import {CoreServices} from '@novel-master/core/registry';
import {ChatComposerDraft} from '@/lib/logic/chat/composer-draft';
import type {FilesService as FilesPort} from '../port/files.port';

export class FilesService implements FilesPort {
    private get templateService() { return CoreServices.get('templateService'); }
    private get vfsService() { return Container.get('vfsService'); }
    private get projectComposerStatusManager() { return Container.get('projectComposerStatusManager'); }
    private get annotateDraftRepository() { return Container.get('annotateDraftRepository'); }

    // nm-style: keep-public — 保存唯一出口：经 vfsService.save 落盘并记 user 版本（FileEditorScreen 消费）
    /** 保存文件：经文件树服务 save(path, content)；会话文件（传了 sessionId）内容有变化时刷新状态条投影。 */
    async saveFile(p: {sessionId?: string; path: string; content: string}): Promise<Result<void, AppError>> {
        const saved = await this.vfsService.save(p.path, p.content);
        if (!saved.ok) {
            return Result.err(saved.error);
        }
        if (p.sessionId != null && saved.value.changed) {
            const attachments = await this.projectComposerStatusManager.forSession(p.sessionId);
            const annotateDraft = this.annotateDraftRepository;
            ChatComposerDraft.applyComposerStatusAttachmentsReplace({sessionId: p.sessionId, attachments, annotateDraft});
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
