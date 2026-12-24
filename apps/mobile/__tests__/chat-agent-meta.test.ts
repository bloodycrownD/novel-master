import {describe, expect, it, jest} from '@jest/globals';
import {AppError} from '@novel-master/core/common';
import {ChatAgentMeta} from '@/lib/logic/chat/chat-agent-meta';

// R16 两端同构链合并后，load 只经 agentRegistry 行调核心 resolveSessionAgentMeta
// （归一判定/模型三态标签/modelSource 优先级链都在核心，由核心测试锁）；本文件
// 断言对象搬合并后形态：契约映射（tokenLabel 槽位本侧填、modelDisabled 不透传）
// 与 Result 通道透传。isLocked/isModelLocked/isDeleted 纯函数用例原样保留。

// 核心会话 agent meta 形状（SessionAgentMeta，无 tokenLabel/modelDisabled 由桌面消费）。
function coreMeta(overrides: Record<string, unknown> = {}) {
    return {
        source: 'session',
        agentId: 'default',
        agentName: '全局助手',
        modelLabel: 'GPT-4',
        hasDedicatedModel: false,
        modelSource: 'session',
        ...overrides,
    };
}

function mockDeps(resolve: jest.Mock) {
    return {agentRegistry: {resolveSessionAgentMeta: resolve}};
}

describe('loadChatAgentMeta（R16 合并后形态）', () => {
    it('session 来源：核心解析结果原样映射，tokenLabel 槽位本侧填空串', async () => {
        const resolve = jest.fn(async () => ({
            ok: true as const,
            value: coreMeta({agentName: '会话引用助手'}),
        }));
        const loaded = await ChatAgentMeta.load(
            mockDeps(resolve) as never,
            'proj-1',
            'sess-1',
        );
        expect(resolve).toHaveBeenCalledWith({projectId: 'proj-1', sessionId: 'sess-1'});
        if (!loaded.ok) throw loaded.error;
        const meta = loaded.value;
        expect(meta.source).toBe('session');
        expect(meta.agentName).toBe('会话引用助手');
        expect(meta.agentId).toBe('default');
        // 无 agent pin → session（默认跟随会话）
        expect(meta.modelSource).toBe('session');
        expect(meta.modelLabel).toBe('GPT-4');
        // mobile 契约的 tokenLabel 槽位由本侧填（全文 token 标签另路拼装）
        expect(meta.tokenLabel).toBe('');
    });

    it('modelSource=agent-pin：核心判定原样透传，hasDedicatedModel 透传', async () => {
        const resolve = jest.fn(async () => ({
            ok: true as const,
            value: coreMeta({hasDedicatedModel: true, modelSource: 'agent-pin', modelLabel: 'Pinned'}),
        }));
        const loaded = await ChatAgentMeta.load(
            mockDeps(resolve) as never,
            'proj-1',
            'sess-1',
        );
        if (!loaded.ok) throw loaded.error;
        expect(loaded.value.hasDedicatedModel).toBe(true);
        expect(loaded.value.modelSource).toBe('agent-pin');
        expect(loaded.value.tokenLabel).toBe('');
    });

    it('输出映射与核心成员返回等价：单次调用、字段逐位对齐（原 T-C1 输出等价断言；并行编排已收核心）', async () => {
        const resolve = jest.fn(async () => ({
            ok: true as const,
            value: coreMeta({agentId: 'default', modelLabel: 'GPT-4'}),
        }));
        const loaded = await ChatAgentMeta.load(mockDeps(resolve) as never, 'proj-1', 'sess-1');
        expect(resolve).toHaveBeenCalledTimes(1);
        if (!loaded.ok) throw loaded.error;
        expect(loaded.value).toEqual({
            source: 'session',
            agentId: 'default',
            agentName: '全局助手',
            modelLabel: 'GPT-4',
            tokenLabel: '',
            hasDedicatedModel: false,
            modelSource: 'session',
        });
    });
});

// ── au/C-orch-2（cr-fix-spec 条目 9，方向 b）：错误归一口径 ─────────────────
// 归一判定随成员进核心（RESOLVE_KEYS → source='none' 的 ok meta），本侧断言对象
// 搬「核心返回值经 load 原样映射」形态；其它已知失败沿 Result.err 原样透传，
// 由调用方走「锁定 + 错误文案」报错态——错误成因绝不冒充「已被删除」。
describe('loadChatAgentMeta 错误归一口径（au/C-orch-2）', () => {
    it('核心归一的 none meta（agent 解析失败）原样映射为待重选态（既有口径不回归）', async () => {
        const resolve = jest.fn(async () => ({
            ok: true as const,
            value: coreMeta({source: 'none', agentId: undefined, agentName: '未配置 Agent', modelLabel: '—'}),
        }));
        const loaded = await ChatAgentMeta.load(mockDeps(resolve) as never, 'proj-1', 'sess-1');
        if (!loaded.ok) throw loaded.error;
        const meta = loaded.value;
        expect(meta.source).toBe('none');
        expect(meta.agentId).toBeUndefined();
        expect(meta.agentName).toBe('未配置 Agent');
        // 待重选判据：已加载且 none → 可弹 picker 重选
        expect(ChatAgentMeta.isDeleted(meta)).toBe(true);
        expect(ChatAgentMeta.isLocked(meta)).toBe(false);
    });

    it('CHAT_INVALID_ARGUMENT（如配置缺失/迁移未跑）沿 Result.err 原样透传——调用方 meta 停 undefined，锁定且不可弹重选', async () => {
        const resolve = jest.fn(async () => ({
            ok: false as const,
            error: new AppError('CHAT_INVALID_ARGUMENT', {detail: 'session 配置缺失'}),
        }));
        const loaded = await ChatAgentMeta.load(mockDeps(resolve) as never, 'proj-1', 'sess-1');
        expect(loaded.ok).toBe(false);
        if (!loaded.ok) {
            expect(loaded.error).toBeInstanceOf(AppError);
        }
        // 调用方按 !ok 收口后 meta 保持 undefined：未加载锁定态，绝无「已删待重选」语义。
        expect(ChatAgentMeta.isDeleted(undefined)).toBe(false);
        expect(ChatAgentMeta.isLocked(undefined)).toBe(true);
    });
});

// ── session-agent-locked-after-delete：isAgentLocked / isModelLocked 拆分 ──
// none 态（绑定的智能体已被删除）下智能体卡放开为「待重选」，模型卡维持锁定，
// 避免删除智能体后引用它的会话被锁死无法切换。
describe('isAgentLocked / isModelLocked 拆分（none 态智能体卡放开待重选）', () => {
    const sessionMeta: ChatAgentMetaContract = {
        source: 'session',
        agentId: 'agent-a',
        agentName: 'Alpha',
        modelLabel: 'Model-1',
        tokenLabel: '',
        hasDedicatedModel: false,
        modelSource: 'session',
    };
    // loadChatAgentMeta 在 agent 解析失败时归一回填的 none meta
    const noneMeta: ChatAgentMetaContract = {
        source: 'none',
        agentId: undefined,
        agentName: '未配置 Agent',
        modelLabel: '—',
        tokenLabel: '',
        hasDedicatedModel: false,
        modelSource: 'session',
    };
    const pinnedMeta: ChatAgentMetaContract = {
        ...sessionMeta,
        hasDedicatedModel: true,
        modelSource: 'agent-pin',
    };

    it('isAgentLocked：仅 meta 未加载时锁定，none 态放开为待重选', () => {
        // meta 还没加载出来 → 锁定，避免加载中误触
        expect(ChatAgentMeta.isLocked(undefined)).toBe(true);
        // 智能体已被删除（none）→ 不再锁死，可点击弹 picker 重选
        expect(ChatAgentMeta.isLocked(noneMeta)).toBe(false);
        expect(ChatAgentMeta.isLocked(sessionMeta)).toBe(false);
    });

    it('isModelLocked：维持原口径——meta 空或 none 态锁定，session 态看 agent-pin', () => {
        expect(ChatAgentMeta.isModelLocked(undefined)).toBe(true);
        // 智能体没了，pin 的模型无从解析 → 模型卡仍锁，重选智能体后自然解锁
        expect(ChatAgentMeta.isModelLocked(noneMeta)).toBe(true);
        expect(ChatAgentMeta.isModelLocked(pinnedMeta)).toBe(true);
        expect(ChatAgentMeta.isModelLocked(sessionMeta)).toBe(false);
    });

    it('isAgentDeleted：仅已加载且 source=none 时为 true（待重选判据）', () => {
        // meta 未加载时不能断言「已删」，返回 false
        expect(ChatAgentMeta.isDeleted(undefined)).toBe(false);
        expect(ChatAgentMeta.isDeleted(noneMeta)).toBe(true);
        expect(ChatAgentMeta.isDeleted(sessionMeta)).toBe(false);
    });
});
