/**
 * 常驻工作区服务端口（原 BlockStore capture 已退役）。实现住
 * `impl/workplace-block.service.ts`（WorkplaceBlockManager 类，实例经
 * 登记表 `Container.get('workplaceBlock')` 取用）。
 */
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
