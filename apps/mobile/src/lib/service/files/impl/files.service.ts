/**
 * 文件服务的实现：供其它层做程序化文件操作（文件编辑器的会话保存、技能包导入的
 * 字节拾取）与模板同步。文件树读写一律经 `apps/mobile/src/api/vfs` 的 VfsService，
 * 本服务不再转发。会话写入通道开关经 userVfsTurnRepository 仓储行（spec §3.2
 * #16），包 manager 与 repository，返回 Result；调用方只经这一个服务互引，不直引
 * 仓储实现。端口面见 `../port/files.port.ts`。
 */
import {type AppError, type Result} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import type {PickedImportBytes} from '@/lib/repository/vfs-io/port/vfs-io.port';
import type {FilesService as FilesPort} from '../port/files.port';

export class FilesService implements FilesPort {
    private get sessions() { return Container.get('sessions'); }
    private get userVfsTurnManager() { return Container.get('userVfsTurnManager'); }
    private get userVfsTurnRepository() { return Container.get('userVfsTurnRepository'); }
    private get vfsIoRepository() { return Container.get('vfsIoRepository'); }

    // nm-style: keep-public — 会话保存唯一出口：写通道经 userVfsTurnManager 行同参透传（FileEditorScreen 消费）
    /** 会话 scope：保存文件经 userVfsTurn（含锚点 diff 与外部漂移检测）。 */
    sessionSaveFile(p: {sessionId: string; path: string; content: string}): Promise<Result<void, unknown>> {
        return this.userVfsTurnManager.sessionSaveFile({sessionId: p.sessionId, path: p.path, content: p.content});
    }

    /** 选 zip + 拷入缓存 + 读字节 + 归档检查（技能表单页导入预检用）；用户取消返回 null。 */
    // nm-style: keep-public — 文件服务的出口：技能表单页（screens/skills）按依赖方向只经 service 互引，不直引 lib/repository
    pickBytes(): Promise<Result<PickedImportBytes | null, AppError>> {
        return this.vfsIoRepository.pickImportBytes('zip');
    }

    // nm-style: keep-public — 特性开关的只读薄委托（FileEditorScreen / useVfsFileManager 消费）；开关的 refresh 装配原样留在 bootstrap
    /** 会话写入通道（unified tool turn）是否启用：经 userVfsTurnRepository 读核心开关。 */
    unifiedToolTurnEnabled(): boolean {
        return this.userVfsTurnRepository.isUnifiedToolTurnEnabled();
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
