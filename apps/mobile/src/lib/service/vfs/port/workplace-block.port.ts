/**
 * 常驻工作区服务端口（原 BlockStore capture 已退役）。实现住
 * `impl/workplace-block.service.ts`（WorkplaceBlockManager 类，实例经
 * 登记表 `Container.get('workplaceBlock')` 取用）。
 */
import type {SessionScope} from '../../../model/scope/session-scope';

export interface WorkplaceBlockService {
    /**
     * 手动重置常驻工作区缓存：清会话文件缓存域，并清 Composer 上条。
     * 不必清 annotate store。
     */
    clearSessionKkv(scope: SessionScope): Promise<{workplaceDisplay: string; capturedAtMs: number}>;
}
