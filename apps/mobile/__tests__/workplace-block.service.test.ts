/**
 * workplace-block.service：手动重置 → clearSession + 清 Composer 上条。
 * 服务 impl 单测直调登记假件后取行（spec §测试），不再 mock 跨域 impl。
 */
import {describe, expect, it, jest, beforeEach} from '@jest/globals';

const mockRefresh = jest.fn(async () => undefined);

import {Container} from '@/lib/container'

describe('workplace-block.service', () => {
    beforeEach(() => {
        mockRefresh.mockClear();
    });

    it('clearSessionWorkplaceKkv 经 resetSessionCache 清会话缓存并刷新状态条', async () => {
        const resetSessionCache = jest.fn(async () => undefined);
        // 对象装配改道（原字面量假 deps 直构）：假件逐名登记进登记表，实例经 workplaceBlock 行取（类内取值属性调用时现取）。
        Container.register('userVfsTurnRepository', {resetSessionCache} as never);
        Container.register('projectComposerStatusManager', {refreshAfterSessionKkvCleared: mockRefresh} as never);
        const service = Container.get('workplaceBlock');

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
