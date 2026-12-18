/**
 * workplace-block.service：手动重置 → 清会话文件缓存域 + 清 Composer 上条。
 * 服务 impl 单测直调登记假件后取行（spec §测试），不再 mock 跨域 impl。
 */
import {describe, expect, it, jest, beforeEach} from '@jest/globals';

const mockRefresh = jest.fn(async () => undefined);

import {CoreServices} from '@novel-master/core/registry';
import {Container} from '@/lib/container'

describe('workplace-block.service', () => {
    beforeEach(() => {
        mockRefresh.mockClear();
    });

    it('clearSessionKkv 经 sessionCacheService.clearFileCache 清会话文件缓存域并刷新状态条', async () => {
        const clearFileCache = jest.fn(async () => ({ok: true as const, value: undefined}));
        // 对象装配改道（原字面量假 deps 直构）：清缓存依赖走核心行 sessionCacheService，
        // 状态条走手机端行，均经登记表登记（类内取值属性调用时现取）。
        CoreServices.register('sessionCacheService', {clearFileCache} as never);
        Container.register('projectComposerStatusManager', {refreshAfterSessionKkvCleared: mockRefresh} as never);
        const service = Container.get('workplaceBlock');

        const block = await service.clearSessionKkv({
            projectId: 'p',
            sessionId: 's',
        });
        expect(clearFileCache).toHaveBeenCalledWith('s');
        // 十七期第2轮签名审计：refresh 的 runtime 首参是死参已删，scope 形状不变。
        expect(mockRefresh).toHaveBeenCalledWith({
            projectId: 'p',
            sessionId: 's',
        });
        expect(block.workplaceDisplay).toBe('');
    });
});
