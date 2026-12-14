/**
 * 常驻工作区服务实现（原 BlockStore capture 已退役）。会话缓存清场经
 * userVfsTurnRepository 行的 core resetSessionCache（R4/§3.2 写点改道），composer 状态条
 * 投影留手机端。端口面见 `../port/workplace-block.port.ts`。
 *
 * @module lib/service/vfs/impl/workplace-block.service
 */
import type {WorkplaceBlockService as WorkplaceBlockPort, SessionWorkplaceBlockScope} from '../port/workplace-block.port';
import {Container} from '@/lib/container';

// nm-style: keep-public — spec：service 是页面的唯一出口；内联会把清缓存编排搬进宿主 hook，破坏「页面 → service → repository」分层。
export class WorkplaceBlockManager implements WorkplaceBlockPort {
    private get userVfsTurnRepository() { return Container.get('userVfsTurnRepository'); }
    private get projectComposerStatusManager() { return Container.get('projectComposerStatusManager'); }

    /**
   * 手动重置常驻工作区缓存：经核心 resetSessionCache 清会话规则快照 / 文件缓存域
   * （sessionKkv 整会话清），并清 Composer 上条。不必清 annotate store。
   */
    async clearSessionKkv(scope: SessionWorkplaceBlockScope): Promise<{workplaceDisplay: string; capturedAtMs: number}> {
        await this.userVfsTurnRepository.resetSessionCache({sessionId: scope.sessionId});
        await this.projectComposerStatusManager.refreshAfterSessionKkvCleared(scope);
        return {workplaceDisplay: '', capturedAtMs: Date.now()};
    }
}
