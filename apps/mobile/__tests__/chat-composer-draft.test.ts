import {describe, expect, it, jest} from '@jest/globals';
import {ChatComposerDraft} from '../src/lib/logic/chat/composer-draft';
import {LogFactory, Result} from '@novel-master/core/common';
import {CoreServices} from '@novel-master/core/registry';

// annotateDraftService 模块级单例已随「不许模块级导出实例」退役：改取核心
// annotateDraft 常驻行（store 单例住行缓存，实例语义与旧单例一致）。
const annotateDraftService = CoreServices.get('annotateDraftService');

describe('chat-composer-draft', () => {
    it('reads and writes per session', () => {
        ChatComposerDraft.write('s1', 'hello');
        expect(ChatComposerDraft.readState('s1').text).toBe('hello');
        expect(ChatComposerDraft.readState('s2').text).toBe('');
    });

    it('clears draft when text and attachments are empty', () => {
        ChatComposerDraft.write('s3', 'draft');
        ChatComposerDraft.write('s3', '');
        expect(ChatComposerDraft.readState('s3').text).toBe('');
    });

    it('整表替换状态条；不保留 attach', () => {
        ChatComposerDraft.writeState('s-rd', {
            text: 'keep',
            attachments: [
                {
                    name: '/ref.md',
                    source: 'attach',
                    type: 'text',
                    content: null,
                    path: '/ref.md',
                },
            ],
        });
        ChatComposerDraft.applyComposerStatusAttachmentsReplace({
            sessionId: 's-rd',
            attachments: [
                {
                    name: '/a.md',
                    source: 'workplace',
                    type: 'text',
                    content: null,
                    path: '/a.md',
                },
                {
                    name: '/u.md',
                    source: 'user_ops',
                    type: 'text',
                    content: null,
                    path: '/u.md',
                },
            ],
            annotateDraft: annotateDraftService,
        });
        ChatComposerDraft.applyComposerStatusAttachmentsReplace({
            sessionId: 's-rd',
            attachments: [
                {
                    name: '/b.md',
                    source: 'workplace',
                    type: 'text',
                    content: null,
                    path: '/b.md',
                },
            ],
            annotateDraft: annotateDraftService,
        });
        const state = ChatComposerDraft.readState('s-rd');
        expect(state.text).toBe('keep');
        expect(state.attachments.map(a => `${a.source}:${a.path}`)).toEqual([
            'workplace:/b.md',
        ]);
        expect(state.attachments.every(a => a.source !== 'attach')).toBe(true);
    });

    it('T-AN1: replace projected 后再 ∪ annotate，chip 不被冲掉', () => {
        annotateDraftService.resetForTests();
        const sessionId = 's-an1-m';
        annotateDraftService.add(sessionId, {
            id: 'a1',
            path: '/note.md',
            originalText: 'sel',
            userAnnotation: 'mark',
        });
        annotateDraftService.add(sessionId, {
            id: 'a2',
            path: '/note.md',
            originalText: 'sel2',
            userAnnotation: 'mark2',
        });
        ChatComposerDraft.writeState(sessionId, {
            text: '',
            attachments: [],
        });
        ChatComposerDraft.applyComposerStatusAttachmentsReplace({
            sessionId,
            attachments: [
                {
                    name: '/w.md',
                    source: 'workplace',
                    type: 'text',
                    content: null,
                    path: '/w.md',
                    action: 'workplaceChange',
                },
            ],
            annotateDraft: annotateDraftService,
        });
        const state = ChatComposerDraft.readState(sessionId);
        expect(
            state.attachments.map(a => `${a.action ?? a.source}:${a.path}`),
        ).toEqual(['workplaceChange:/w.md', 'annotate:/note.md']);
        // 同 path 两条草稿仍只一只 chip
        expect(state.attachments.filter(a => a.action === 'annotate').length).toBe(
            1,
        );
        annotateDraftService.resetForTests();
    });

    it('CD-5: hydrateChatComposerDraftFromDb 遇非法附件不清空正文', async () => {
        // 历史行：草稿正文写到一半，attachments 数组里混了一条今天不合法的
        // 附件（未知键 → .strict() 拒绝）。旧口径整对象一次 safeParse 会连带
        // 正文一起判废；新口径逐条丢弃非法项，正文逐字保留。
        const raw = JSON.stringify({
            text: '我写了一半',
            attachments: [
                {
                    name: '/ref.md',
                    source: 'attach',
                    type: 'text',
                    content: null,
                    path: '/ref.md',
                    legacyUnknownKey: 'x',
                },
            ],
        });
        const sessions = {
            queryById: jest.fn(async () => Result.ok<{composerDraftJson: string} | null>({composerDraftJson: raw})),
            updateByParams: jest.fn(async () => Result.ok({composerDraftJson: raw})),
        };

        const hydratedResult = await ChatComposerDraft.hydrateFromDb('s-cd5', sessions);
        if (!hydratedResult.ok) throw hydratedResult.error;
        const hydrated = hydratedResult.value;

        // 断言写成「等于具体那个非空字符串」：写「非空」在返回空串时恒红、
        // 在返回 undefined 时恒绿，两种退化都测不出牙齿。
        expect(hydrated.text).toBe('我写了一半');
        expect(ChatComposerDraft.readState('s-cd5').text).toBe('我写了一半');
        // 非法附件被逐条丢弃；且草稿 attach chip 本就不映回（只保留状态条）。
        expect(hydrated.attachments).toEqual([]);
        expect(sessions.queryById).toHaveBeenCalledWith('s-cd5');
    });
});

/**
 * T-CA2（mobile 存储侧）：tokenRanges 全链透传（D1）。
 *
 * 口径必须锁死：`undefined`（旧草稿 / 带外写入，允许兜底扫描）≠ `[]`
 * （确认无胶囊，禁止扫描）；序列化侧 undefined **不写自有键**。
 */
describe('chat-composer-draft · tokenRanges 持久化（D1）', () => {
    it('T-CA2: 带 ranges 写→读 roundtrip（缓存 / DB JSON / 水化逐字段相等）', async () => {
        let stored: string | null = null;
        const sessions = {
            queryById: jest.fn(async () => Result.ok<{composerDraftJson: string} | null>(stored === null ? null : {composerDraftJson: stored})),
            updateByParams: jest.fn(
                async (changes: {id: string; composerDraftJson: string | null}) => {
                    stored = changes.composerDraftJson;
                    return Result.ok({composerDraftJson: changes.composerDraftJson});
                },
            ),
        };
        const ranges = [
            {start: 0, end: 3},
            {start: 8, end: 15},
        ];

        ChatComposerDraft.writeState(
            's-ca2-storage',
            {text: '$技能 中间 $另一个', attachments: [], tokenRanges: ranges},
            sessions,
        );

        expect(ChatComposerDraft.readState('s-ca2-storage').tokenRanges).toEqual(
            ranges,
        );
        await new Promise(resolve => setImmediate(resolve));
        expect(JSON.parse(stored!)).toEqual({
            text: '$技能 中间 $另一个',
            attachments: [],
            tokenRanges: ranges,
        });

        const hydratedResult = await ChatComposerDraft.hydrateFromDb(
            's-ca2-storage',
            sessions,
        );
        if (!hydratedResult.ok) throw hydratedResult.error;
        expect(hydratedResult.value.tokenRanges).toEqual(ranges);
        expect(ChatComposerDraft.readState('s-ca2-storage').tokenRanges).toEqual(
            ranges,
        );
    });

    it('T-CA2: 无 ranges（undefined）→ JSON 与缓存对象都没有 tokenRanges 自有键', async () => {
        let stored: string | null = null;
        const sessions = {
            queryById: jest.fn(async () => Result.ok<{composerDraftJson: string} | null>(stored === null ? null : {composerDraftJson: stored})),
            updateByParams: jest.fn(
                async (changes: {id: string; composerDraftJson: string | null}) => {
                    stored = changes.composerDraftJson;
                    return Result.ok({composerDraftJson: changes.composerDraftJson});
                },
            ),
        };

        // 三参调用（既有形态，零改动）：undefined 原样透传，不臆造 `[]`。
        ChatComposerDraft.write('s-ca2-undef', '手输 $foo', sessions);

        const cached = ChatComposerDraft.readState('s-ca2-undef');
        expect(Object.prototype.hasOwnProperty.call(cached, 'tokenRanges')).toBe(
            false,
        );
        await new Promise(resolve => setImmediate(resolve));
        const payload = JSON.parse(stored!) as Record<string, unknown>;
        expect(Object.prototype.hasOwnProperty.call(payload, 'tokenRanges')).toBe(
            false,
        );

        // 旧 JSON 水化：parse 不写自有键，缓存条目同样没有。
        const undefResult = await ChatComposerDraft.hydrateFromDb(
            's-ca2-undef',
            sessions,
        );
        if (!undefResult.ok) throw undefResult.error;
        expect(
            Object.prototype.hasOwnProperty.call(undefResult.value, 'tokenRanges'),
        ).toBe(false);
        expect(
            Object.prototype.hasOwnProperty.call(
                ChatComposerDraft.readState('s-ca2-undef'),
                'tokenRanges',
            ),
        ).toBe(false);
    });

    it('T-CA2: 空数组 []（确认无胶囊）roundtrip 保留，不退化为 undefined', async () => {
        let stored: string | null = null;
        const sessions = {
            queryById: jest.fn(async () => Result.ok<{composerDraftJson: string} | null>(stored === null ? null : {composerDraftJson: stored})),
            updateByParams: jest.fn(
                async (changes: {id: string; composerDraftJson: string | null}) => {
                    stored = changes.composerDraftJson;
                    return Result.ok({composerDraftJson: changes.composerDraftJson});
                },
            ),
        };

        ChatComposerDraft.writeState(
            's-ca2-empty',
            {text: '手输$foo', attachments: [], tokenRanges: []},
            sessions,
        );
        await new Promise(resolve => setImmediate(resolve));

        const payload = JSON.parse(stored!) as Record<string, unknown>;
        expect(payload.tokenRanges).toEqual([]);

        const emptyResult = await ChatComposerDraft.hydrateFromDb(
            's-ca2-empty',
            sessions,
        );
        if (!emptyResult.ok) throw emptyResult.error;
        expect(emptyResult.value.tokenRanges).toEqual([]);
    });

    it('T-CA2/P0-2: applyComposerStatusAttachmentsReplace 保留 prev.tokenRanges（[] 不被投影链抹掉）', () => {
        // 水化链 hydrate → project → apply：投影重建缓存条目时丢字段会让
        // 「确认无胶囊」退化为 undefined，手输 `$foo` 每次水化被升格。
        ChatComposerDraft.writeState('s-ca2-replace', {
            text: '手输$foo',
            attachments: [],
            tokenRanges: [],
        });

        ChatComposerDraft.applyComposerStatusAttachmentsReplace({
            sessionId: 's-ca2-replace',
            attachments: [
                {
                    name: '/w.md',
                    source: 'workplace',
                    type: 'text',
                    content: null,
                    path: '/w.md',
                },
            ],
            annotateDraft: annotateDraftService,
        });

        expect(ChatComposerDraft.readState('s-ca2-replace').tokenRanges).toEqual([]);

        // 有值场景同样保留（引用落文后投影刷新不发丢区间）。
        ChatComposerDraft.writeState('s-ca2-replace2', {
            text: '$技能',
            attachments: [],
            tokenRanges: [{start: 0, end: 3}],
        });
        ChatComposerDraft.applyComposerStatusAttachmentsReplace({
            sessionId: 's-ca2-replace2',
            attachments: [],
            annotateDraft: annotateDraftService,
        });
        expect(ChatComposerDraft.readState('s-ca2-replace2').tokenRanges).toEqual([
            {start: 0, end: 3},
        ]);
    });

    it('T-CA2: 第 4 参覆盖写（undefined 明确清掉旧区间，供全屏回填 undefined 口径）', async () => {
        ChatComposerDraft.writeState('s-ca2-override', {
            text: '$技能',
            attachments: [],
            tokenRanges: [{start: 0, end: 3}],
        });
        expect(ChatComposerDraft.readState('s-ca2-override').tokenRanges).toEqual([
            {start: 0, end: 3},
        ]);

        ChatComposerDraft.write('s-ca2-override', '改写后的正文');
        expect(
            Object.prototype.hasOwnProperty.call(
                ChatComposerDraft.readState('s-ca2-override'),
                'tokenRanges',
            ),
        ).toBe(false);
    });
});

describe('chat-composer-draft 持久化失败（infra/B-2）', () => {
    it('updateByParams reject：warn 有日志、无 unhandled rejection、内存缓存不受影响', async () => {
        // 落库失败告警已迁到 AppLog（core LogFactory）通道：scope 即旧 console 前缀方括号里的标识。
        const records: {level: string; scope: string; message: string; detail?: Record<string, unknown>}[] = [];
        const detach = LogFactory.addSink({write: record => records.push(record)});
        const unhandled: unknown[] = [];
        const onUnhandled = (reason: unknown) => {
            unhandled.push(reason);
        };
        process.on('unhandledRejection', onUnhandled);
        const sessions = {
            queryById: jest.fn(async () => Result.ok<{composerDraftJson: string} | null>(null)),
            updateByParams: jest.fn(async () => {
                throw new Error('db locked');
            }),
        };
        try {
            // 覆盖三条 void 落库路径：persistAttachTextDraft、两侧皆空 set null、clear set null。
            ChatComposerDraft.write('s-persist', 'hello', sessions);
            ChatComposerDraft.writeState(
                's-persist',
                {
                    text: 'state',
                    attachments: [],
                },
                sessions,
            );
            ChatComposerDraft.write('s-persist', '', sessions);
            ChatComposerDraft.writeState(
                's-persist',
                {
                    text: '',
                    attachments: [],
                },
                sessions,
            );
            ChatComposerDraft.clear('s-persist', sessions);
            await new Promise(resolve => setImmediate(resolve));

            const warns = records.filter(record => record.level === 'warn' && record.scope === 'chat.composer-draft');
            expect(warns.length).toBeGreaterThanOrEqual(1);
            expect(warns[0]!.message).toBe('persist draft failed');
            expect(warns[0]!.detail).toEqual(
                expect.objectContaining({error: expect.objectContaining({name: 'Error', message: 'db locked'})}),
            );
            expect(unhandled).toEqual([]);
            // 落库失败不影响内存缓存语义。
            expect(ChatComposerDraft.readState('s-persist').text).toBe('');
        } finally {
            process.off('unhandledRejection', onUnhandled);
            detach();
        }
    });
});
