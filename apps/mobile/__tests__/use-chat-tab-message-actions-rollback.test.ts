/**
 * T-M2/T-M3 / T-UD1–T-UD3：Mobile 回滚确认文案、undo_send Composer draft 与工作区批注恢复。
 */
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {CoreServices} from '@novel-master/core/registry';
import {AttachmentXmlCodec} from '../../../packages/core/dist/internal/domain/component/chat/attachment/attachment-xml-codec.js';
import { type ChatMessageData, type MessageAttachment } from '@novel-master/core/model/message';
import {MessageAttachmentSchema} from '../test-utils/core-shim';
import {Result, type AppError} from '@novel-master/core/common';
import {ChatComposerDraft} from '../src/lib/logic/chat/composer-draft';

// 核心出口单例随对象装配退役：annotateDraft 经常驻行现取（与生产装配同源，进程级单例语义一致）。
const annotateDraftService = CoreServices.get('annotateDraftService');
import {useChatTabMessageActions} from '@/lib/hooks/chat/useChatTabMessageActions';
import {fakeServices} from '../test-utils/fake-services';
import {SessionsApi} from '@/lib/service/chat/impl/sessions-api.service';
import {ProjectComposerStatusService} from '@/lib/service/projects/impl/project-composer-status.service';
import {ProjectComposerStatusManager} from '@/lib/manager/project-composer-status.manager';
import {ChatRepository} from '@/lib/repository/chat/impl/chat.repository';
import {DefaultChatService} from '@/lib/service/chat/impl/chat.service';

const mockRollbackWithDraft = jest.fn<(...args: unknown[]) => Promise<{ok: boolean; value?: unknown}>>();
const mockReloadMessages = jest.fn<(force?: boolean) => Promise<unknown>>();
const mockSetDraftRestoreToken = jest.fn<(updater: number | ((t: number) => number)) => void>();
const mockShowToast = jest.fn();
const mockRefreshChatTokenLabel = jest.fn<() => Promise<void>>();

jest.mock('@react-native-clipboard/clipboard', () => ({
    __esModule: true,
    default: {setString: jest.fn()},
}));

// 回滚链已切登记表取件（spec §10.1）：Container.get 接 fake-services 槽，读未填槽即抛。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

// 草稿落库句柄（旧 runtime.sessions 同缝搬进槽 deps，Result 端口形状）：落库
// payload 断言落 mockSessions.updateByParams。
const mockSessions = {
    queryById: jest.fn(async (_id: string) => Result.ok<null>(null)),
    updateByParams: jest.fn(async (changes: {id: string; composerDraftJson: string | null}) => Result.ok({id: changes.id, composerDraftJson: changes.composerDraftJson})),
};

// messageRollback 槽给字面量替身（R20 后 hook 只在回滚失败分流时触三查询；rollback
// 本体已迁核心 rollbackWithDraft，改经 sessionFs 槽断言调用契约——sessionFs 是
// SessionFsServiceFactory 装配的会话文件域服务行）；
// chat 槽用真装配（isUndoSendEligible/editableText/descriptor/applyTextEdit 逐字转调
// 核心单例，判定与文案规则本体由核心测试锁）；
// chatSessionsApi 槽用真类 + 字面量假 deps（writeComposerState 走真 ChatComposerDraft
// 链，缓存与落库断言不弱化）；projectComposerStatus 槽放真服务（零依赖纯函数：状态条
// replace 与 forSession 的 chip 投影直接吃 annotate store）。
// 批注草稿经登记表取件（Container.get('annotateDraft')）：impl 改类（§五 5.5），槽给真类
// 实例（annotateDraftRepository = 核心静态单例，registry 行同款装配）（spec §10.1）。
// annotateDraftRepository 槽 = 核心 annotateDraft 常驻行实例（对象装配后薄类无构造参数，类内取值属性现取）。
fakeServices('annotateDraftRepository', annotateDraftService);
fakeServices('annotateDraft', new (require('../src/lib/service/chat/impl/annotate-draft.service').AnnotateDraftService)());
fakeServices('messageRollback', {isRevisionBackfillRequired: () => false, readRevisionBackfillMissingPaths: () => [], isVfsDegradable: () => false});
fakeServices('sessionFs', {rollbackWithDraft: mockRollbackWithDraft});
// 依赖拆槽（对象装配后服务/仓储无构造参数）：chatRepository / sessions / state 等按取值属性清单登记，
// agentRegistry 最小假件保住 SessionsApi.loadAgentMeta 参数求值取件链；projectComposerStatus
// 薄壳转调 manager 行（真管理器无参构造）。
fakeServices('chatRepository', new ChatRepository());
fakeServices('chat', new DefaultChatService());
// 草稿落库句柄（writeComposerState 经 SessionsApi 的 sessions 取值属性现取）：落库
// payload 断言落 mockSessions.updateByParams。
fakeServices('sessions', mockSessions);
fakeServices('agentRegistry', {resolveSessionAgentMeta: jest.fn()});
fakeServices('chatSessionsApi', new SessionsApi());
fakeServices('projectComposerStatusManager', new ProjectComposerStatusManager());
fakeServices('projectComposerStatus', new ProjectComposerStatusService());

// 确认弹窗桥替身：自动按「回滚」（确认位）收场，对齐旧 Alert mock 自动点按钮的打法。
const mockAppConfirm = jest.fn<(...args: unknown[]) => Promise<'confirm' | 'middle' | 'cancel' | null>>();
jest.mock('@/lib/app-confirm', () => ({
    AppConfirm: {confirm: (...args: unknown[]) => mockAppConfirm(...args)},
}));

function plainUserMessage(
    text: string,
    attachments?: ChatMessageData['attachments'],
): ChatMessageData {
    return {
        id: 'm-user',
        sessionId: 's1',
        seq: 2,
        role: 'user',
        content: {blocks: [{type: 'text', text}]},
        provider: null,
        raw: null,
        createdAtMs: 1,
        hidden: false,
        ...(attachments != null && attachments.length > 0 ? {attachments} : {}),
    };
}

function assistantMessage(): ChatMessageData {
    return {
        id: 'm-asst',
        sessionId: 's1',
        seq: 3,
        role: 'assistant',
        content: {blocks: [{type: 'text', text: 'reply'}]},
        provider: null,
        raw: null,
        createdAtMs: 2,
        hidden: false,
    };
}

function mountActions(chatMessages: ChatMessageData[]) {
    let api: ReturnType<typeof useChatTabMessageActions> | undefined;
    function Harness() {
        api = useChatTabMessageActions({
            projectId: 'p1',
            sessionId: 's1',
            chatMessages,
            reloadMessages: mockReloadMessages,
            setDraftRestoreToken: mockSetDraftRestoreToken,
            agentRunning: false,
            resetStreamingDisplay: jest.fn(),
            showToast: mockShowToast,
            refreshChatTokenLabel: mockRefreshChatTokenLabel,
            bumpWorktreeUiToken: jest.fn(),
            reloadLists: jest.fn<() => Promise<Result<void, AppError>>>(),
            setCurrentSession: jest.fn<(sessionId: string) => Promise<void>>(),
            setChatSubview: jest.fn(),
            setConversationPanel: jest.fn(),
            setMessageEditPrompt: jest.fn(),
        });
        return null;
    }
    act(() => {
        TestRenderer.create(React.createElement(Harness));
    });
    return api!;
}

describe('useChatTabMessageActions rollback', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockAppConfirm.mockResolvedValue('confirm');
        annotateDraftService.resetForTests();
        mockRollbackWithDraft.mockResolvedValue({ok: true, value: undefined});
        mockReloadMessages.mockResolvedValue([]);
        mockSetDraftRestoreToken.mockImplementation(
            (updater: number | ((t: number) => number)) => {
                if (typeof updater === 'function') {
                    updater(0);
                }
            },
        );
    });

    afterEach(() => {
        annotateDraftService.resetForTests();
    });

    it('T-M1: plain user 确认文案含「及之后」', async () => {
        const api = mountActions([plainUserMessage('hello')]);

        await act(async () => {
            api.handleMessageMenuAction(plainUserMessage('hello'), 'rollback');
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(mockAppConfirm).toHaveBeenCalledWith(
            expect.objectContaining({
                title: '回滚到此消息',
                message: expect.stringMatching(/及之后/),
            }),
        );
    });

    it('T-M2/T-TX2: undo_send 成功后写 draft 原文（含 @路径）；无 attach chip', async () => {
        ChatComposerDraft.writeState('s1', {text: 'old draft', attachments: []});
        const anchorText = '请看 @/a.md';
        const attachments = [
            {
                name: '/w.md',
                source: 'workplace' as const,
                type: 'text' as const,
                content: null,
                path: '/w.md',
            },
            {
                name: '/a.md',
                source: 'attach' as const,
                type: 'text' as const,
                content: null,
                path: '/a.md',
            },
        ];
        const anchor = plainUserMessage(anchorText, attachments);
        const api = mountActions([anchor]);

        await act(async () => {
            api.handleMessageMenuAction(anchor, 'rollback');
            await Promise.resolve();
            await Promise.resolve();
        });

        // R20：回滚与锚点角色草稿处理合并进核心 rollbackWithDraft；端上断言调用契约
        // （mode 词汇换算：UI undo_send → 核心 undo-send）与投影恢复。
        expect(mockRollbackWithDraft).toHaveBeenCalledWith(
            expect.objectContaining({projectId: 'p1', sessionId: 's1', messageId: 'm-user', mode: 'undo-send'}),
        );
        expect(ChatComposerDraft.readState('s1').text).toBe(anchorText);
        expect(ChatComposerDraft.readState('s1').text).toContain('@/a.md');
        const draftAttachments = ChatComposerDraft.readState('s1').attachments ?? [];
        expect(draftAttachments).toEqual([]);
        expect(draftAttachments.some(a => a.source === 'attach')).toBe(false);
        expect(mockSetDraftRestoreToken).toHaveBeenCalled();
    });

    it('T-CA8: undo_send 恢复不带 tokenRanges（undefined 而非 []），允许下次水化兜底一次', async () => {
        // 预置旧草稿带区间：恢复必须把它清成「无字段」，不能被旧区间沿用。
        ChatComposerDraft.writeState('s1', {
            text: 'old draft',
            attachments: [],
            tokenRanges: [{start: 0, end: 3}],
        });
        const anchor = plainUserMessage('继续写 $技能');
        const api = mountActions([anchor]);

        await act(async () => {
            api.handleMessageMenuAction(anchor, 'rollback');
            await Promise.resolve();
            await Promise.resolve();
        });

        const draft = ChatComposerDraft.readState('s1');
        expect(draft.text).toBe('继续写 $技能');
        // 缓存对象无自有键（不是 tokenRanges: undefined / []）。
        expect(Object.prototype.hasOwnProperty.call(draft, 'tokenRanges')).toBe(
            false,
        );

        // 落库 payload 同样无字段（undefined 原样透传，不臆造 []）。
        const written = mockSessions.updateByParams.mock.calls
            .map(([changes]) => changes.composerDraftJson)
            .filter((json): json is string => json != null)
            .map(json => JSON.parse(json) as Record<string, unknown>)
            .filter(payload => payload.text === '继续写 $技能');
        expect(written.length).toBeGreaterThan(0);
        expect('tokenRanges' in written[0]!).toBe(false);
    });

    it('T-S5: undo_send 成功后 refreshChatTokenLabel 被调用', async () => {
        const anchor = plainUserMessage('hello');
        const api = mountActions([anchor]);

        await act(async () => {
            api.handleMessageMenuAction(anchor, 'rollback');
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(mockRollbackWithDraft).toHaveBeenCalled();
        expect(mockRefreshChatTokenLabel).toHaveBeenCalled();
    });

    it('T-TX2: 编辑打开弹窗不污染 Composer draft；仅 undo_send 回填正文', async () => {
        ChatComposerDraft.writeState('s1', {
            text: 'keep-me',
            attachments: [
                {
                    name: '/w.md',
                    source: 'workplace' as const,
                    type: 'text' as const,
                    content: null,
                    path: '/w.md',
                },
                {
                    name: '/old.md',
                    source: 'attach' as const,
                    type: 'text' as const,
                    content: null,
                    path: '/old.md',
                },
            ],
        });
        const editText = '请看 @/a.md';
        const messageAttachments = [
            {
                name: '/a.md',
                source: 'attach' as const,
                type: 'text' as const,
                content: null,
                path: '/a.md',
            },
        ];
        const target = plainUserMessage(editText, messageAttachments);
        const setMessageEditPrompt = jest.fn();
        let api: ReturnType<typeof useChatTabMessageActions> | undefined;
        function Harness() {
            api = useChatTabMessageActions({
                projectId: 'p1',
                sessionId: 's1',
                chatMessages: [target],
                reloadMessages: mockReloadMessages,
                setDraftRestoreToken: mockSetDraftRestoreToken,
                agentRunning: false,
                resetStreamingDisplay: jest.fn(),
                showToast: mockShowToast,
                refreshChatTokenLabel: mockRefreshChatTokenLabel,
                bumpWorktreeUiToken: jest.fn(),
                reloadLists: jest.fn<() => Promise<Result<void, AppError>>>(),
                setCurrentSession: jest.fn<(sessionId: string) => Promise<void>>(),
                setChatSubview: jest.fn(),
                setConversationPanel: jest.fn(),
                setMessageEditPrompt,
            });
            return null;
        }
        act(() => {
            TestRenderer.create(React.createElement(Harness));
        });

        await act(async () => {
            api!.handleMessageMenuAction(target, 'edit');
        });

        expect(setMessageEditPrompt).toHaveBeenCalledWith({
            messageId: target.id,
            initialText: editText,
        });
        const draft = ChatComposerDraft.readState('s1');
        expect(draft.text).toBe('keep-me');
        expect(draft.attachments).toEqual([
            {
                name: '/w.md',
                source: 'workplace',
                type: 'text',
                content: null,
                path: '/w.md',
            },
            {
                name: '/old.md',
                source: 'attach',
                type: 'text',
                content: null,
                path: '/old.md',
            },
        ]);
        expect(mockSetDraftRestoreToken).not.toHaveBeenCalled();
    });

    it('T-M3: assistant 回滚不写 draft', async () => {
        ChatComposerDraft.write('s1', 'unchanged');
        const api = mountActions([plainUserMessage('u'), assistantMessage()]);

        await act(async () => {
            api.handleMessageMenuAction(assistantMessage(), 'rollback');
            await Promise.resolve();
            await Promise.resolve();
        });

        // R20：assistant 锚点 → rewind 角色逐字进核心（草稿清空在核心内完成）。
        expect(mockRollbackWithDraft).toHaveBeenCalledWith(
            expect.objectContaining({projectId: 'p1', sessionId: 's1', messageId: 'm-asst', mode: 'rewind'}),
        );
        expect(ChatComposerDraft.readState('s1').text).toBe('unchanged');
        expect(mockSetDraftRestoreToken).not.toHaveBeenCalled();
    });

    it('T-UD1: undo_send 含 annotate → store 含 path 草稿 + chip；与未发送并存', async () => {
        annotateDraftService.add('s1', {
            id: 'unsent-keep',
            path: '/keep.md',
            originalText: '未发送原文',
            userAnnotation: '未发送说明',
        });
        const annotateAtt = AttachmentXmlCodec.encodeAnnotateAttachment({
            id: 'sent-ann',
            path: '/chapter/a.md',
            originalText: '选中原文',
            userAnnotation: '请改短',
        });
        const anchor = plainUserMessage('请看批注', [annotateAtt]);
        const api = mountActions([anchor]);

        await act(async () => {
            api.handleMessageMenuAction(anchor, 'rollback');
            await Promise.resolve();
            await Promise.resolve();
        });

        // R20 断言对象搬家：undo_send 的「锚点附件 decode → add 恢复草稿」收进核心
        // rollbackWithDraft（undo-send 分支），恢复规则断言随迁核心测试；端上保留
        // 调用契约（mode 换算）、hook 不动 store（未发送草稿保留）与正文投影断言。
        expect(mockRollbackWithDraft).toHaveBeenCalledWith(
            expect.objectContaining({projectId: 'p1', sessionId: 's1', messageId: 'm-user', mode: 'undo-send'}),
        );
        expect(ChatComposerDraft.readState('s1').text).toBe('请看批注');
        const drafts = annotateDraftService.list('s1');
        expect(
            drafts.some(d => d.id === 'unsent-keep' && d.path === '/keep.md'),
        ).toBe(true);
        const chips = annotateDraftService.chips('s1');
        expect(
            chips.some(c => c.path === '/keep.md' && c.action === 'annotate'),
        ).toBe(true);
        const draftAttachments = ChatComposerDraft.readState('s1').attachments ?? [];
        expect(draftAttachments.some(a => a.source === 'attach')).toBe(false);
    });

    it('T-UD2: undo_send 无 annotate → store 不新增；正文恢复；attachments 仍 []', async () => {
        ChatComposerDraft.writeState('s1', {text: 'old', attachments: []});
        const anchor = plainUserMessage('仅正文 @/a.md', [
            {
                name: '/a.md',
                source: 'attach' as const,
                type: 'text' as const,
                content: null,
                path: '/a.md',
            },
        ]);
        const api = mountActions([anchor]);

        await act(async () => {
            api.handleMessageMenuAction(anchor, 'rollback');
            await Promise.resolve();
            await Promise.resolve();
        });

        // R20 断言对象搬家：「无 annotate 附件 → store 不新增」的判定收进核心
        // rollbackWithDraft（undo-send 分支只 add 合法解析项）；端上锁调用契约、
        // 正文恢复与 hook 不写 store。
        expect(mockRollbackWithDraft).toHaveBeenCalledWith(
            expect.objectContaining({projectId: 'p1', sessionId: 's1', messageId: 'm-user', mode: 'undo-send'}),
        );
        expect(ChatComposerDraft.readState('s1').text).toBe('仅正文 @/a.md');
        expect(annotateDraftService.list('s1')).toEqual([]);
        expect(annotateDraftService.chips('s1')).toEqual([]);
        expect(ChatComposerDraft.readState('s1').attachments ?? []).toEqual([]);
    });

    it('T-UD3: undo_send 伪 path __message__: / /__message__: → 不写入文件批注 store', async () => {
        // 手工伪 path（消息批注 builder 已移除；历史防御）
        const msgAtt: MessageAttachment = {
            name: '__message__:m-99:d1',
            source: 'user_ops',
            type: 'text',
            content:
                '<action name="annotate">\n{"path":"__message__:m-99:d1","messageId":"m-99","originalText":"气泡选区","userAnnotation":"批一下"}\n</action>',
            path: '__message__:m-99:d1',
            action: 'annotate',
        };
        const withSlash: MessageAttachment = {
            ...msgAtt,
            path: `/${msgAtt.path}`,
            name: `/${msgAtt.path}`,
        };
        const anchor = plainUserMessage('消息批注 Undo', [msgAtt, withSlash]);
        const api = mountActions([anchor]);

        await act(async () => {
            api.handleMessageMenuAction(anchor, 'rollback');
            await Promise.resolve();
            await Promise.resolve();
        });

        // R20 断言对象搬家：伪 path 附件的防御过滤收进核心 rollbackWithDraft 的
        // 附件恢复读取（annotate hydrator）；端上锁调用契约、正文恢复与 hook 不写 store。
        expect(mockRollbackWithDraft).toHaveBeenCalledWith(
            expect.objectContaining({projectId: 'p1', sessionId: 's1', messageId: 'm-user', mode: 'undo-send'}),
        );
        expect(ChatComposerDraft.readState('s1').text).toBe('消息批注 Undo');
        expect(annotateDraftService.list('s1')).toEqual([]);
        expect(annotateDraftService.chips('s1')).toEqual([]);
        expect(ChatComposerDraft.readState('s1').attachments ?? []).toEqual([]);
    });

    it('T-UD4/T-UOL7: undo_send 含历史 user_ops 附件 → 无 user_ops chip；正文恢复', async () => {
        // 历史消息手改附件（展示兼容保留的 DTO 形状）；ops store 已拆除，验证不映回 chip
        const opsAtt: MessageAttachment = {
            name: '/chapter/a.md',
            source: 'user_ops',
            type: 'text',
            content: null,
            path: '/chapter/a.md',
            action: 'edit',
        };
        const anchor = plainUserMessage('请看手改', [opsAtt]);
        const api = mountActions([anchor]);

        await act(async () => {
            api.handleMessageMenuAction(anchor, 'rollback');
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(mockRollbackWithDraft).toHaveBeenCalledWith(
            expect.objectContaining({mode: 'undo-send'}),
        );
        expect(ChatComposerDraft.readState('s1').text).toBe('请看手改');
        const draftAttachments = ChatComposerDraft.readState('s1').attachments ?? [];
        expect(draftAttachments.some(a => a.source === 'attach')).toBe(false);
        expect(
            draftAttachments.some(
                a => a.source === 'user_ops' && a.action !== 'annotate',
            ),
        ).toBe(false);
    });

    it('T-UD5/T-UOL7: rewind 不映回消息手改附件', async () => {
        const opsAtt: MessageAttachment = {
            name: '/no.md',
            source: 'user_ops',
            type: 'text',
            content: null,
            path: '/no.md',
            action: 'write',
        };
        // assistant 锚点 → rewind；即便误带 user_ops 也不映回
        const asst: ChatMessageData = {
            ...assistantMessage(),
            attachments: [opsAtt],
        };
        const api = mountActions([plainUserMessage('u'), asst]);

        await act(async () => {
            api.handleMessageMenuAction(asst, 'rollback');
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
        });

        // R20：rewind 角色进核心（不映回消息手改附件的恢复语义随锚点角色由核心保证）。
        expect(mockRollbackWithDraft).toHaveBeenCalledWith(
            expect.objectContaining({messageId: 'm-asst', mode: 'rewind'}),
        );
        expect(mockSetDraftRestoreToken).not.toHaveBeenCalled();
    });

    it('T-UD6/G-1: rewind 前预置 user_ops chip → 上条清除、无非 annotate user_ops chip', async () => {
        ChatComposerDraft.writeState('s1', {
            text: 'draft',
            attachments: [
                {
                    name: '/keep.md',
                    source: 'user_ops',
                    type: 'text',
                    content: null,
                    path: '/keep.md',
                    action: 'write',
                },
            ],
        });
        const api = mountActions([plainUserMessage('u'), assistantMessage()]);

        await act(async () => {
            api.handleMessageMenuAction(assistantMessage(), 'rollback');
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
        });

        // R20 断言对象搬家：rewind 的草稿清空（含预置 user_ops chip 的清除）收进核心
        // rollbackWithDraft（rewind 分支），清除断言随迁核心测试；端上锁 rewind 角色
        // 调用契约与「hook 不写投影」（正文 draft 原样）。
        expect(mockRollbackWithDraft).toHaveBeenCalledWith(
            expect.objectContaining({messageId: 'm-asst', mode: 'rewind'}),
        );
        expect(ChatComposerDraft.readState('s1').text).toBe('draft');
    });

    it('B1-8-MA5: undo_send 历史非法附件行 → 部分保留；批注仍可反投影', async () => {
        // 消费链 #2 的观测面：历史消息的 attachments_json 混了一条非法附件
        // （未知键 → .strict() 拒绝）。旧口径整数组判废 ⇒ ChatMessageData.attachments
        // 字段整体缺席 ⇒ useChatTabMessageActions 的 `target.attachments ?? []`
        // 拿到 [] ⇒ 批注恢复不回来。新口径逐条丢弃非法项，合法那条照常在。
        const annotateAtt = AttachmentXmlCodec.encodeAnnotateAttachment({
            id: 'sent-b18',
            path: '/chapter/a.md',
            originalText: '选中原文',
            userAnnotation: '请改短',
        });
        const raw = JSON.stringify([
            annotateAtt,
            {
                name: '/legacy.md',
                source: 'user_ops',
                type: 'text',
                content: null,
                path: '/legacy.md',
                legacyUnknownKey: 'x',
            },
        ]);
        const parsedAttachments = JSON.parse(raw);
        // 读侧只做 JSON 解析、不逐条降级：存量非法附件由迁移 chat-message-attachments-prune-v1 清掉。
        expect(parsedAttachments).toHaveLength(2);
        expect(parsedAttachments?.[0]).toMatchObject({
            action: 'annotate',
            path: '/chapter/a.md',
        });

        const anchor = plainUserMessage('请看历史批注', parsedAttachments ?? undefined);
        const api = mountActions([anchor]);

        await act(async () => {
            api.handleMessageMenuAction(anchor, 'rollback');
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(mockRollbackWithDraft).toHaveBeenCalledWith(
            expect.objectContaining({projectId: 'p1', sessionId: 's1', messageId: 'm-user', mode: 'undo-send'}),
        );
        expect(ChatComposerDraft.readState('s1').text).toBe('请看历史批注');
        // R20 断言对象搬家：从存活附件反投影批注草稿收进核心 rollbackWithDraft
        // （undo-send 分支），恢复断言随迁核心测试；端上保留锚点附件实参（核心在
        // 事务前自取的同一份）经 hook 传入契约与正文投影。
        const draftAttachments = ChatComposerDraft.readState('s1').attachments ?? [];
        expect(
            draftAttachments.some(a => a.path === '/legacy.md'),
        ).toBe(false);
    });
});
