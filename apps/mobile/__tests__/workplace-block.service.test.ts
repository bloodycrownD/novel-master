/**
 * workplace-block.service：手动重置 → 只清会话文件缓存域；批注草稿是用户未发送
 * 的内容，重置不清（T-MB5）。服务 impl 单测直调登记假件后取行（spec §测试）。
 */
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';

import {CoreServices} from '@novel-master/core/registry';
import {Container} from '@/lib/container'
import {createMemoryComposerDraftService} from '../test-utils/memory-composer-draft';

const annotateDraftCoreService = createMemoryComposerDraftService();

describe('workplace-block.service', () => {
    beforeEach(() => {
        CoreServices.register('sessionCacheService', {clearFileCache: jest.fn(async () => ({ok: true as const, value: undefined}))} as never);
        CoreServices.register('composerDraftService', annotateDraftCoreService);
        annotateDraftCoreService.drafts.clear();
    });

    afterEach(() => {
        annotateDraftCoreService.drafts.clear();
    });

    it('clearSessionKkv 经 sessionCacheService.clearFileCache 清会话文件缓存域，批注草稿保留', async () => {
        await annotateDraftCoreService.addAnnotate('s', {id: 'a1', path: '/keep.md', originalText: 'k', userAnnotation: '批注'});
        const service = Container.get('workplaceBlock');

        const block = await service.clearSessionKkv({
            projectId: 'p',
            sessionId: 's',
        });
        expect(CoreServices.get('sessionCacheService').clearFileCache).toHaveBeenCalledWith('s');
        expect(block.workplaceDisplay).toBe('');
        // 手动重置不清批注：整份草稿原样保留。
        expect(annotateDraftCoreService.drafts.get('s')?.annotates).toHaveLength(1);
    });
});
