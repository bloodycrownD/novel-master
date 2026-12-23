/**
 * Composer 状态条投影服务实现：同层依赖整改②后是 ProjectComposerStatusManager
 * （登记行 projectComposerStatusManager，投影编排逻辑本体在该管理器）的逐方法
 * 转调壳。本类保留服务行（projectComposerStatus）供既有取用通道，行为与返回值
 * 逐字不变。端口面见 `../port/project-composer-status.port.ts`。
 */
import { type MessageAttachment } from '@novel-master/core/model/message';
import {Container} from '@/lib/container';
import type {ProjectComposerStatusService as ProjectComposerStatusPort} from '../port/project-composer-status.port';

/** Composer 状态条投影服务：session 真源 → 状态条 attachments（仅 annotate chip；逻辑本体住 projectComposerStatusManager）。 */
export class ProjectComposerStatusService implements ProjectComposerStatusPort {
    // Composer 状态条投影管理器（登记行 projectComposerStatusManager，投影编排单源）：取值属性，调用时才查登记表。
    private get projectComposerStatusManager() {
        return Container.get('projectComposerStatusManager');
    }

    /** session 真源 → 状态条 attachments（仅 annotate chip）。 */
    async forSession(sessionId: string): Promise<MessageAttachment[]> {
        return this.projectComposerStatusManager.forSession(sessionId);
    }

    /**
   * Undo 中间态 / 手动重置常驻：直接清空状态条（Undo 可作中间态，随后反投影）。
   */
    async refreshAfterSessionKkvCleared(scope: {readonly projectId: string; readonly sessionId: string}): Promise<void> {
        return this.projectComposerStatusManager.refreshAfterSessionKkvCleared(scope);
    }

    /**
   * 置位 / 压缩成功：project(annotate)（`apply` 内 ∪ annotate）；禁止终态强制 `[]`。
   */
    async refreshAfterFloorOrCompaction(scope: {readonly projectId: string; readonly sessionId: string}): Promise<void> {
        return this.projectComposerStatusManager.refreshAfterFloorOrCompaction(scope);
    }
}
