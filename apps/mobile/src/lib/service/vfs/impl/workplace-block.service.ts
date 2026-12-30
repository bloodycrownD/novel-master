/**
 * 常驻工作区服务实现（原 BlockStore capture 已退役）。会话文件缓存清场经核心行
 * sessionCacheService.clearFileCache；批注草稿是用户未发送的内容，手动重置不清
 * （负责人拍板）。端口面见 `../port/workplace-block.port.ts`。
 *
 * @module lib/service/vfs/impl/workplace-block.service
 */
import type {SessionScope} from '../../../model/scope/session-scope';
import {CoreServices} from '@novel-master/core/registry';
import type {WorkplaceBlockService as WorkplaceBlockPort} from '../port/workplace-block.port';

// nm-style: keep-public — spec：service 是页面的唯一出口；内联会把清缓存编排搬进宿主 hook，破坏「页面 → service → repository」分层。
export class WorkplaceBlockManager implements WorkplaceBlockPort {
    private get sessionCacheService() { return CoreServices.get('sessionCacheService'); }

    /**
     * 手动重置常驻工作区缓存：经核心 sessionCacheService.clearFileCache 清会话文件缓存域，
     * 只动 file_cache；批注草稿保留。
     */
    // nm-style: keep-public — WorkplaceBlockService 端口实现（调用方经 Container 取件按名调用），不是可内联的单点函数。
    async clearSessionKkv(scope: SessionScope): Promise<{workplaceDisplay: string; capturedAtMs: number}> {
        await this.sessionCacheService.clearFileCache(scope.sessionId);
        return {workplaceDisplay: '', capturedAtMs: Date.now()};
    }
}
