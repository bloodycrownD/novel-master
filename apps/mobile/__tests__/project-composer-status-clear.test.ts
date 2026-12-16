/**
 * T-CR5：置位/压缩 refresh 推仅 annotate 投影；Undo 路径仍可先空。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';
import {CoreServices} from '@novel-master/core/registry';

const mockReplace = jest.fn();

jest.mock('@/lib/logic/chat/composer-draft', () => ({
    ChatComposerDraft: {
        applyComposerStatusAttachmentsReplace: (...args: unknown[]) =>
            mockReplace(...args),
    },
}));

// 树内组件已切 registry 取件：Container.get 接 fake-services 槽（spec §10.1）。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

import {fakeServices} from '../test-utils/fake-services';
import {ProjectComposerStatusService} from '@/lib/service/projects/impl/project-composer-status.service'
import {ProjectComposerStatusManager} from '@/lib/manager/project-composer-status.manager'

// 对象装配后服务/管理器均无构造参数：核心 annotateDraft 常驻行实例放 annotateDraftRepository 槽
// （resetForTests/add 断言面直达草稿真源），manager 槽给无参真类，薄壳无参构造——
// 装配与生产登记行同源。
const annotateDraftService = CoreServices.get('annotateDraftService');
fakeServices('annotateDraftRepository', annotateDraftService);
fakeServices('projectComposerStatusManager', new ProjectComposerStatusManager());
const service = new ProjectComposerStatusService();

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
