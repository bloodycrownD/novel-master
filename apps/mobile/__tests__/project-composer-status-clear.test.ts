/**
 * T-CR5：置位/压缩 refresh 推仅 annotate 投影；Undo 路径仍可先空。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';
import { annotateDraftService } from '@novel-master/core/service/chat';

const mockReplace = jest.fn();

jest.mock('@/lib/logic/chat/composer-draft', () => ({
    ChatComposerDraft: {
        applyComposerStatusAttachmentsReplace: (...args: unknown[]) =>
            mockReplace(...args),
    },
}));

import {ProjectComposerStatusService} from '@/lib/service/projects/impl/project-composer-status.service'

// 真服务实例包 core 单例（annotateDraftRepo 行的包装对象与生产装配同源）。
const service = new ProjectComposerStatusService({annotateDraftRepo: annotateDraftService});

describe('composer status after kkv clear (T-CR5)', () => {
    beforeEach(() => {
        mockReplace.mockClear();
        annotateDraftService.resetForTests();
    });

    it('Undo/手动：refreshComposerStatusAfterSessionKkvCleared 以空 attachments 替换', async () => {
        await service.refreshAfterSessionKkvCleared({
            projectId: 'p',
            sessionId: 's1',
        });
        expect(mockReplace).toHaveBeenCalledWith({
            sessionId: 's1',
            attachments: [],
            annotateDraft: annotateDraftService,
        });
    });

    it('T-CR5: 置位/压缩 refreshComposerStatusAfterFloorOrCompaction 推仅 annotate 投影（非强制 []）', async () => {
        annotateDraftService.add('s1', {
            id: 'a-keep',
            path: '/keep.md',
            originalText: 'k',
            userAnnotation: '批注',
        });
        await service.refreshAfterFloorOrCompaction({
            projectId: 'p',
            sessionId: 's1',
        });
        expect(mockReplace).toHaveBeenCalledWith({
            sessionId: 's1',
            attachments: [
                {
                    name: '/keep.md',
                    source: 'user_ops',
                    type: 'text',
                    content: null,
                    path: '/keep.md',
                    action: 'annotate',
                },
            ],
            annotateDraft: annotateDraftService,
        });
    });
});
