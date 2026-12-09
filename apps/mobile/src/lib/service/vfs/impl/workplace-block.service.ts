/**
 * 常驻工作区服务实现（原 BlockStore capture 已退役）。端口面见
 * `../port/workplace-block.port.ts`。
 *
 * @module lib/service/vfs/impl/workplace-block.service
 */
import type {WorkplaceBlockService as WorkplaceBlockPort, WorkplaceBlockServiceDeps} from '../port/workplace-block.port';

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；内联会把
// 清缓存编排搬进宿主 hook，破坏「页面 → service → repository」分层。
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
/** 常驻工作区服务；deps 由登记行注入（懒解析），service 不自己取 runtime。 */
export function createWorkplaceBlock(deps: WorkplaceBlockServiceDeps): WorkplaceBlockPort {
    return {
        /**
     * 手动重置常驻工作区缓存：clear session kkv，并清 Composer 上条。
     * 不必清 annotate store。
     */
        async clearSessionKkv(scope) {
            await deps.sessionKkv.clearSession(scope.sessionId);
            await deps.projectComposerStatus.refreshAfterSessionKkvCleared(scope);
            return {workplaceDisplay: '', capturedAtMs: Date.now()};
        },
    };
}
