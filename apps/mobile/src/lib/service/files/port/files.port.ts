/**
 * 文件服务端口：供其它层做程序化文件操作（文件编辑器保存）与模板同步；
 * 文件树读写一律经 `apps/mobile/src/api/vfs` 的 VfsService，
 * 不再从这里转发。包 manager 与 repository，返回 Result；调用方只经这一个端口
 * 互引，不直引仓储实现。实现住 `impl/files.service.ts`。
 */
import {type AppError, type Result} from '@novel-master/core/common';

export interface FilesService {
    // nm-style: keep-public — 保存唯一出口：经 vfsService.save 落盘并记 user 版本（FileEditorScreen 消费）
    /** 保存文件：统一走文件树服务 save(path, content)；会话文件内容有变化时刷新状态条投影。 */
    saveFile(p: {sessionId?: string; path: string; content: string}): Promise<Result<void, AppError>>;
    // nm-style: keep-public — 模板同步两口的手机端出口（useVfsTemplateSync 消费），同参委托 sessions 服务
    /** 会话工作区拉取项目模板：镜像 sessions 条目的 pullSessionTemplate。 */
    sessionTemplatePull(sessionId: string): Promise<Result<void, AppError>>;
    /** 会话工作区推回项目模板：镜像 sessions 条目的 pushSessionTemplate。 */
    sessionTemplatePush(sessionId: string): Promise<Result<void, AppError>>;
}
