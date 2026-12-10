/**
 * workplace-block.service：手动重置 → clearSession + 清 Composer 上条。
 * 服务 impl 单测直调工厂传字面量假 deps（spec §10.2），不再 mock 跨域 impl。
 */
import {describe, expect, it, jest, beforeEach} from '@jest/globals';

const mockRefresh = jest.fn(async () => undefined);

import {WorkplaceBlockManager} from '@/lib/service/vfs/impl/workplace-block.service'

describe('workplace-block.service', () => {
    beforeEach(() => {
        mockRefresh.mockClear();
    });

    it('clearSessionWorkplaceKkv 经 resetSessionCache 清会话缓存并刷新状态条', async () => {
        const resetSessionCache = jest.fn(async () => undefined);
        const deps = {userVfsTurnRepo: {resetSessionCache}, projectComposerStatus: {refreshAfterSessionKkvCleared: mockRefresh}} as never;
        const service = new WorkplaceBlockManager(deps);

        const block = await service.clearSessionKkv({
            projectId: 'p',
            sessionId: 's',
        });
        expect(resetSessionCache).toHaveBeenCalledWith({sessionId: 's'});
        // 十七期第2轮签名审计：refresh 的 runtime 首参是死参已删，scope 形状不变。
        expect(mockRefresh).toHaveBeenCalledWith({
            projectId: 'p',
            sessionId: 's',
        });
        expect(block.workplaceDisplay).toBe('');
    });
});
