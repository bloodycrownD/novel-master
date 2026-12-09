/**
 * 常驻工作区服务端口（原 BlockStore capture 已退役）。实现住
 * `impl/workplace-block.service.ts`（createWorkplaceBlock(deps) 工厂，实例经
 * 登记表 `Services.get('workplaceBlock')` 取用）。
 */
import type {SessionKkvService} from '@novel-master/core/service/session-kkv';
import type {ProjectComposerStatusService} from '@/lib/service/service-set.port';

/** 手动重置链依赖：会话级 kkv 清口 + Composer 状态条投影（成员名 = 登记表条目名）。 */
export interface WorkplaceBlockServiceDeps {
    readonly sessionKkv: SessionKkvService;
    readonly projectComposerStatus: ProjectComposerStatusService;
}

export interface SessionWorkplaceBlockScope {
    readonly projectId: string;
    readonly sessionId: string;
}

export interface WorkplaceBlockService {
    /**
   * 手动重置常驻工作区缓存：clear session kkv，并清 Composer 上条。
   * 不必清 annotate store。
   */
    clearSessionKkv(scope: SessionWorkplaceBlockScope): Promise<{workplaceDisplay: string; capturedAtMs: number}>;
}
