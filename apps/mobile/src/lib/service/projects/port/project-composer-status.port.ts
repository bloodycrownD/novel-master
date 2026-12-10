/**
 * Composer 状态条投影服务端口：仅 annotate（user ops 拆除后收窄保留，D7）。
 * 实现住 `impl/project-composer-status.service.ts`。
 */
import {type AnnotateDraftService} from '@novel-master/core/service/chat';
import {type MessageAttachment} from '@novel-master/core/model/chat';

export type ProjectComposerStatusServiceDeps = {readonly annotateDraftRepo: AnnotateDraftService};

export interface ProjectComposerStatusService {
    /** session 真源 → 状态条 attachments（仅 annotate chip）。 */
    forSession(sessionId: string): Promise<MessageAttachment[]>;
    /**
   * Undo 中间态 / 手动重置常驻：直接清空状态条（Undo 可作中间态，随后反投影）。
   *
   * 正文 + `@` attach 由 replace 保留；本方法只清 UI 上条。
   */
    refreshAfterSessionKkvCleared(scope: {readonly projectId: string; readonly sessionId: string}): Promise<void>;
    /**
   * 置位 / 压缩成功：project(annotate)（`apply` 内 ∪ annotate）；禁止终态强制 `[]`。
   * annotate store 保留。
   */
    refreshAfterFloorOrCompaction(scope: {readonly projectId: string; readonly sessionId: string}): Promise<void>;
}
