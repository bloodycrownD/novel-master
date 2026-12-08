/**
 * 常驻工作区服务端口（原 BlockStore capture 已退役）。实现住
 * `impl/workplace-block.service.ts`。
 */
import type {MobileNovelMasterRuntime} from '@/lib/manager/runtime.port';

export interface SessionWorkplaceBlockScope {
    readonly projectId: string;
    readonly sessionId: string;
}

export interface WorkplaceBlockService {
    /**
   * 手动重置常驻工作区缓存：clear session kkv，并清 Composer 上条。
   * 不必清 annotate store。
   */
    clearSessionKkv(runtime: MobileNovelMasterRuntime, scope: SessionWorkplaceBlockScope): Promise<{workplaceDisplay: string; capturedAtMs: number}>;
}
