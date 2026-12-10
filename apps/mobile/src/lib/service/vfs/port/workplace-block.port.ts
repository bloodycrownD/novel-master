/**
 * 常驻工作区服务端口（原 BlockStore capture 已退役）。实现住
 * `impl/workplace-block.service.ts`（WorkplaceBlockManager 类，实例经
 * 登记表 `Services.get('workplaceBlock')` 取用）。
 */
import type {ProjectComposerStatusService} from '@/lib/service/service-set.port';
import type {UserVfsTurnRepo} from '@/lib/repository/vfs/port/user-vfs-turn.port';

/** 手动重置链依赖：userVfsTurn 仓储（会话缓存清场）+ Composer 状态条投影（成员名 = 登记表条目名）。 */
export interface WorkplaceBlockServiceDeps {
    /** userVfsTurn 仓储（登记行 userVfsTurnRepo）：clearSessionKkv 经核心 resetSessionCache 清会话规则快照 / 文件缓存域。 */
    readonly userVfsTurnRepo: UserVfsTurnRepo;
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
