/**
 * Mobile 批注草稿链路烟测（主测在 core）：批注并入整份输入框草稿持久化后，
 * annotateDraftRepository / annotateDraft 两层异步 Result 转调核心
 * ComposerDraftService（T-MB1）：空 sessionId 读空、写静默 no-op；subscribe
 * 同步透传；发送意图判定不受改造影响（T-AN4）。
 */
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import {CoreServices} from '@novel-master/core/registry';
import {createMemoryComposerDraftService, type MemoryComposerDraftService} from '../test-utils/memory-composer-draft';
import {AnnotateDraftRepository} from '../src/lib/repository/annotate-draft/impl/annotate-draft.repository';
import {AnnotateDraftService} from '../src/lib/service/chat/impl/annotate-draft.service';
import {fakeServices, resetFakeServices} from '../test-utils/fake-services';

const annotateDraftCoreService = createMemoryComposerDraftService();
const ChatAttachmentScanService = CoreServices.get('chatAttachmentScanService');

// annotateDraft 服务经登记表取仓储行：Container.get 接 fake-services 槽，读未填槽即抛。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

const draft = {
    id: 'a1',
    path: '/wire.md',
    originalText: 'x',
    userAnnotation: 'y',
};

beforeEach(() => {
    CoreServices.install({composerDraftService: annotateDraftCoreService});
    fakeServices('annotateDraftRepository', new AnnotateDraftRepository());
});

afterEach(() => {
    resetFakeServices();
    annotateDraftCoreService.drafts.clear();
});

describe('AnnotateDraftRepository（核心 composerDraftService 现取）', () => {
    it('add → list/has/chips 全异步 Result；annotate 并入整份草稿、正文保留', async () => {
        annotateDraftCoreService.drafts.set('s1', {text: '正文', attachments: [], annotates: []});
        const repository = new AnnotateDraftRepository();
        const added = await repository.add('s1', draft);
        expect(added.ok).toBe(true);
        const list = await repository.list('s1');
        expect(list.ok).toBe(true);
        expect(list.value).toEqual([draft]);
        const has = await repository.has('s1');
        expect(has).toEqual({ok: true, value: true});
        const chips = await repository.chips('s1');
        expect(chips.ok).toBe(true);
        expect(chips.value).toHaveLength(1);
        expect(chips.value[0]).toMatchObject({path: '/wire.md', action: 'annotate', source: 'user_ops'});
        // 整份草稿：save 语义保留正文与批注。
        expect(annotateDraftCoreService.drafts.get('s1')).toMatchObject({text: '正文', annotates: [draft]});
    });

    it('update / remove 按 id 生效并广播；空白 sessionId 读空、写 no-op', async () => {
        const repository = new AnnotateDraftRepository();
        await repository.add('s1', draft);
        const changed = await repository.update('s1', 'a1', {userAnnotation: '改过'});
        expect(changed.ok).toBe(true);
        const list = await repository.list('s1');
        expect(list.value?.[0]?.userAnnotation).toBe('改过');
        const removed = await repository.remove('s1', 'a1');
        expect(removed.ok).toBe(true);
        await expect(repository.list('s1')).resolves.toEqual({ok: true, value: []});

        // 空白 sessionId：读空 / false / []，写静默成功。
        await expect(repository.list(undefined)).resolves.toEqual({ok: true, value: []});
        await expect(repository.has('')).resolves.toEqual({ok: true, value: false});
        await expect(repository.chips(undefined)).resolves.toEqual({ok: true, value: []});
        await expect(repository.clear(undefined)).resolves.toEqual({ok: true, value: undefined});
    });

    it('chips 按 path 去重并过滤 __message__: 伪 path', async () => {
        const repository = new AnnotateDraftRepository();
        await repository.add('s1', draft);
        await repository.add('s1', {...draft, id: 'a2', path: '__message__:m-1:d1'});
        await repository.add('s1', {...draft, id: 'a3'});
        const chips = await repository.chips('s1');
        expect(chips.value?.map(c => c.path)).toEqual(['/wire.md']);
    });

    it('subscribe 同步透传：批注变更广播会话 id，退订后不再收', async () => {
        const repository = new AnnotateDraftRepository();
        const received: string[] = [];
        const unsubscribe = repository.subscribe(id => received.push(id));
        await repository.add('s1', draft);
        unsubscribe();
        await repository.add('s1', {...draft, id: 'a2'});
        expect(received).toEqual(['s1']);
    });
});

describe('AnnotateDraftService（annotateDraft 行薄委托）', () => {
    it('list/has/chips/add/update/remove/clear 逐成员异步转调仓储', async () => {
        const service = new AnnotateDraftService();
        await service.add('s1', draft);
        await expect(service.list('s1')).resolves.toEqual({ok: true, value: [draft]});
        await expect(service.has('s1')).resolves.toEqual({ok: true, value: true});
        const chips = await service.chips('s1');
        expect(chips.value).toHaveLength(1);
        await service.update('s1', 'a1', {userAnnotation: 'z'});
        await expect(service.list('s1')).resolves.toEqual({ok: true, value: [{...draft, userAnnotation: 'z'}]});
        await service.remove('s1', 'a1');
        await expect(service.has('s1')).resolves.toEqual({ok: true, value: false});
        await service.clear('s1');
        await expect(service.list('s1')).resolves.toEqual({ok: true, value: []});
    });

    it('subscribe 透传仓储', async () => {
        const service = new AnnotateDraftService();
        const received: string[] = [];
        const unsubscribe = service.subscribe(id => received.push(id));
        await service.add('s1', draft);
        unsubscribe();
        expect(received).toEqual(['s1']);
    });
});

describe('发送意图（annotate 改造不波及）', () => {
    it('T-AN4: 仅 hasAnnotateDrafts → evaluateSendIntent 可发', () => {
        const intent = ChatAttachmentScanService.evaluateSendIntent({
            text: '',
            canResumeWithoutInput: false,
            hasAnnotateDrafts: true,
            hasModel: true,
        });
        expect(intent.hasSendable).toBe(true);
    });
});
