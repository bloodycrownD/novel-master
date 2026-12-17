/**
 * 文件服务端口：供其它层做程序化文件操作（文件编辑器的会话保存、技能包导入的
 * 字节拾取）与模板同步；文件树读写一律经 `apps/mobile/src/api/vfs` 的 VfsService，
 * 不再从这里转发。包 manager 与 repository，返回 Result；调用方只经这一个端口
 * 互引，不直引仓储实现。实现住 `impl/files.service.ts`。
 */
import {type AppError, type Result} from '@novel-master/core/common';
import type {PickedImportBytes} from '@/lib/repository/vfs-io/port/vfs-io.port';

export interface FilesService {
    // nm-style: keep-public — 形参收缩后的会话保存出口：runtime/vfs 改经 holder 取（FileEditorScreen 消费，不再传 core 对象）
    /** 会话 scope：保存文件经 userVfsTurn（含锚点 diff 与外部漂移检测）。 */
    sessionSaveFile(p: {sessionId: string; path: string; content: string}): Promise<Result<void, unknown>>;
    /** 选 zip + 拷入缓存 + 读字节 + 归档检查（技能表单页导入预检用）；用户取消返回 null。 */
    pickBytes(): Promise<Result<PickedImportBytes | null, AppError>>;
    // nm-style: keep-public — 特性开关的只读薄委托（FileEditorScreen / useVfsFileManager 消费）；开关的 refresh 装配原样留在 bootstrap
    /** 会话写入通道（unified tool turn）是否启用：经 userVfsTurnRepository 读核心开关。 */
    unifiedToolTurnEnabled(): boolean;
    // nm-style: keep-public — 模板同步两口的手机端出口（useVfsTemplateSync 消费），同参委托 sessions 服务
    /** 会话工作区拉取项目模板：镜像 sessions 条目的 pullSessionTemplate。 */
    sessionTemplatePull(sessionId: string): Promise<Result<void, AppError>>;
    /** 会话工作区推回项目模板：镜像 sessions 条目的 pushSessionTemplate。 */
    sessionTemplatePush(sessionId: string): Promise<Result<void, AppError>>;
}
