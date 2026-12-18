/**
 * 文件服务的实现：供其它层做程序化文件操作（文件编辑器的会话保存）与模板同步。
 * 文件树读写一律经 `apps/mobile/src/api/vfs` 的 VfsService，
 * 本服务不再转发。会话写入通道开关与保存经 `api/vfs/user-vfs-turn.service` 的
 * userVfsTurnService 行，返回 Result；调用方只经这一个服务互引，不直引仓储实现。
 * 端口面见 `../port/files.port.ts`。
 */
import {type AppError, Result} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import type {FilesService as FilesPort} from '../port/files.port';

export class FilesService implements FilesPort {
    private get sessions() { return Container.get('sessions'); }
    private get userVfsTurnService() { return Container.get('userVfsTurnService'); }

    // nm-style: keep-public — 会话保存唯一出口：写通道经 userVfsTurnService 行同参透传（FileEditorScreen 消费）
    /** 会话 scope：保存文件经 userVfsTurn（含锚点 diff 与外部漂移检测）；内容没变化返回成功且不刷新状态条。 */
    async sessionSaveFile(p: {sessionId: string; path: string; content: string}): Promise<Result<void, unknown>> {
        const saved = await this.userVfsTurnService.save(p.sessionId, {path: p.path, fileContentAtSave: p.content});
        if (saved == null) {
            return Result.ok(undefined);
        }
        if (!saved.ok) {
            return Result.err(saved.error);
        }
        await this.userVfsTurnService.refreshComposerStatus(p.sessionId);
        return Result.ok(undefined);
    }


    // nm-style: keep-public — 特性开关的只读薄委托（FileEditorScreen / useVfsFileManager 消费）；开关的 refresh 装配原样留在 bootstrap
    /** 会话写入通道（unified tool turn）是否启用：经 userVfsTurnService 读核心开关。 */
    unifiedToolTurnEnabled(): boolean {
        return this.userVfsTurnService.isUnifiedToolTurnEnabled();
    }

    // nm-style: keep-public — 模板同步两口的手机端出口（useVfsTemplateSync 消费），同参委托 sessions 服务
    /** 会话工作区拉取项目模板：镜像 sessions 条目的 pullSessionTemplate。 */
    sessionTemplatePull(sessionId: string): Promise<Result<void, AppError>> {
        return this.sessions.pullSessionTemplate(sessionId);
    }

    /** 会话工作区推回项目模板：镜像 sessions 条目的 pushSessionTemplate。 */
    sessionTemplatePush(sessionId: string): Promise<Result<void, AppError>> {
        return this.sessions.pushSessionTemplate(sessionId);
    }
}
