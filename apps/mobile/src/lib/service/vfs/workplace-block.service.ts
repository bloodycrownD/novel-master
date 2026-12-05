/**
 * 常驻工作区 helpers（原 BlockStore capture 已退役）。
 *
 * @module lib/service/vfs/workplace-block.service
 */
import type {MobileNovelMasterRuntime} from '@/lib/manager/runtime.port';
import {ProjectComposerStatusService} from '@/lib/service/projects/project-composer-status.service';

interface SessionWorkplaceBlockScope {
    readonly projectId: string;
    readonly sessionId: string;
}

export namespace WorkplaceBlockService {
    /**
   * 手动重置常驻工作区缓存：clear session kkv，并清 Composer 上条。
   * 不必清 annotate store。
   */
    export async function clearSessionKkv(runtime: MobileNovelMasterRuntime, scope: SessionWorkplaceBlockScope) {
        await runtime.sessionKkv.clearSession(scope.sessionId);
        await ProjectComposerStatusService.refreshAfterSessionKkvCleared(scope);
        return {workplaceDisplay: '', capturedAtMs: Date.now()};
    }
}
