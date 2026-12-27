/**
 * Composer 状态条投影服务实现：ProjectComposerStatusManager（登记行
 * projectComposerStatusManager，投影单源）的逐方法转调壳。本类保留服务行
 * （projectComposerStatus）供既有取用通道。端口面见 `../port/project-composer-status.port.ts`。
 */
import {Container} from '@/lib/container';
import type {ProjectComposerStatusService as ProjectComposerStatusPort} from '../port/project-composer-status.port';

/** Composer 状态条投影服务：session 真源 → 状态条 attachments（仅 annotate chip；逻辑本体住 projectComposerStatusManager）。 */
export class ProjectComposerStatusService implements ProjectComposerStatusPort {
    // Composer 状态条投影管理器（登记行 projectComposerStatusManager，投影编排单源）：取值属性，调用时才查登记表。
    private get projectComposerStatusManager() {
        return Container.get('projectComposerStatusManager');
    }

    /** session 真源 → 状态条 attachments（仅 annotate chip）。 */
    async forSession(sessionId: string): ReturnType<ProjectComposerStatusPort['forSession']> {
        return this.projectComposerStatusManager.forSession(sessionId);
    }
}
