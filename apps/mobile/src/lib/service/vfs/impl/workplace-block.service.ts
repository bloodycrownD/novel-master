/**
 * 常驻工作区服务实现（原 BlockStore capture 已退役）。端口面见
 * `../port/workplace-block.port.ts`。
 *
 * @module lib/service/vfs/impl/workplace-block.service
 */
import type {MobileNovelMasterRuntime} from '@/lib/manager/runtime.port';
import {ProjectComposerStatusService} from '@/lib/service/projects/impl/project-composer-status.service';
import type {SessionWorkplaceBlockScope, WorkplaceBlockService as WorkplaceBlockPort} from '../port/workplace-block.port';

export const WorkplaceBlockService: WorkplaceBlockPort = {
    /**
   * 手动重置常驻工作区缓存：clear session kkv，并清 Composer 上条。
   * 不必清 annotate store。
   */
    async clearSessionKkv(runtime: MobileNovelMasterRuntime, scope: SessionWorkplaceBlockScope) {
        await runtime.sessionKkv.clearSession(scope.sessionId);
        await ProjectComposerStatusService.refreshAfterSessionKkvCleared(scope);
        return {workplaceDisplay: '', capturedAtMs: Date.now()};
    },
};
