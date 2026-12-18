/**
 * 常驻工作区服务实现（原 BlockStore capture 已退役）。会话文件缓存清场经核心行
 * sessionCacheService.clearFileCache，composer 状态条投影留手机端。端口面见
 * `../port/workplace-block.port.ts`。
 *
 * @module lib/service/vfs/impl/workplace-block.service
 */
import {CoreServices} from '@novel-master/core/registry';
import type {WorkplaceBlockService as WorkplaceBlockPort, SessionWorkplaceBlockScope} from '../port/workplace-block.port';
import {Container} from '@/lib/container';

// nm-style: keep-public — spec：service 是页面的唯一出口；内联会把清缓存编排搬进宿主 hook，破坏「页面 → service → repository」分层。
export class WorkplaceBlockManager implements WorkplaceBlockPort {
    private get sessionCacheService() { return CoreServices.get('sessionCacheService'); }
    private get projectComposerStatusManager() { return Container.get('projectComposerStatusManager'); }

    /**
   * 手动重置常驻工作区缓存：经核心 sessionCacheService.clearFileCache 清会话文件缓存域，
   * 并清 Composer 上条。不必清 annotate store。
   */
    async clearSessionKkv(scope: SessionWorkplaceBlockScope): Promise<{workplaceDisplay: string; capturedAtMs: number}> {
        await this.sessionCacheService.clearFileCache(scope.sessionId);
        await this.projectComposerStatusManager.refreshAfterSessionKkvCleared(scope);
        return {workplaceDisplay: '', capturedAtMs: Date.now()};
    }
}
