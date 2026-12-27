/**
 * Composer 状态条投影服务端口：仅 annotate chip 一路（批注并入整份草稿持久化后，
 * 文件标记与用户操作标记早已拆除）。实现住 `impl/project-composer-status.service.ts`。
 */
import type {AppError, Result} from '@novel-master/core/common';
import type {MessageAttachment} from '@novel-master/core/model/message';

export interface ProjectComposerStatusService {
    /** session 真源 → 状态条 attachments（仅 annotate chip）。 */
    forSession(sessionId: string): Promise<Result<MessageAttachment[], AppError>>;
}
