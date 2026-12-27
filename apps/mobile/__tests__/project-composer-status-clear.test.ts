/**
 * T-MB5：Composer 状态条投影只剩 annotate chip 一路，forSession 经
 * annotateDraftRepository.chips（核心 ComposerDraftService 投影）返回 Result。
 * 置位/压缩/回滚后的 refresh 方法已随「批注并入整份草稿持久化」删除——chip 由
 * 输入框控制器订阅变更信号后重读，投影不再有推送面。
 */
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import {CoreServices} from '@novel-master/core/registry';
import {createMemoryComposerDraftService} from '../test-utils/memory-composer-draft';

// 树内组件已切 registry 取件：Container.get 接 fake-services 槽（spec §10.1）。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

import {fakeServices} from '../test-utils/fake-services';
import {ProjectComposerStatusService} from '@/lib/service/projects/impl/project-composer-status.service'
import {ProjectComposerStatusManager} from '@/lib/manager/project-composer-status.manager'

const annotateDraftCoreService = createMemoryComposerDraftService();
const manager = new ProjectComposerStatusManager();
const service = new ProjectComposerStatusService();

beforeEach(() => {
    CoreServices.install({composerDraftService: annotateDraftCoreService});
    fakeServices('annotateDraftRepository', new (require('@/lib/repository/annotate-draft/impl/annotate-draft.repository').AnnotateDraftRepository)());
    fakeServices('projectComposerStatusManager', manager);
});

afterEach(() => {
    annotateDraftCoreService.drafts.clear();
});

describe('composer status projection (T-MB5)', () => {
    it('forSession 经 annotateDraftRepository.chips 投影 annotate chip（Result）', async () => {
        await annotateDraftCoreService.addAnnotate('s1', {
            id: 'a-keep',
            path: '/keep.md',
            originalText: 'k',
            userAnnotation: '批注',
        });
        await expect(service.forSession('s1')).resolves.toEqual({
            ok: true,
            value: [
                {
                    name: '/keep.md',
                    source: 'user_ops',
                    type: 'text',
                    content: null,
                    path: '/keep.md',
                    action: 'annotate',
                },
            ],
        });
    });

    it('无批注会话投影为空数组；管理器与服务同源', async () => {
        await expect(manager.forSession('s2')).resolves.toEqual({ok: true, value: []});
        const chips = await manager.forSession('s1');
        expect(chips.ok).toBe(true);
        await expect(service.forSession('s2')).resolves.toEqual({ok: true, value: []});
    });
});
