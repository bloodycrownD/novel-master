import {describe, expect, it, jest} from '@jest/globals';
import {AppError, Result} from '@novel-master/core/common';
import {ModelDisplayName} from '@novel-master/core/model/provider';
import {ChatAgentMeta} from '@/lib/logic/chat/chat-agent-meta';
import {coreT} from '@/lib/utils/i18n/core';
import type {ChatAgentMeta as ChatAgentMetaContract} from '@/lib/model/chat/chat-agent-meta';

// R16 两端同构链合并后 load 又收过一轮：核心 resolveSessionAgentMeta 成员与 meta 的
// source/modelSource/hasDedicatedModel 三字段全部退役（契约收敛为
// {agentId, agentName, modelLabel, tokenLabel}），解析链（会话 → 智能体两层解析 →
// 模型三态标签）收进本模块自编排。本文件断言壳侧契约映射（agentId null = 待重选、
// tokenLabel 槽位本侧填空串、agent pin 优先于会话覆盖、模型禁用/缺失落「模型不存在」）
// 与 Result 通道透传。isLocked/isModelLocked/isDeleted 纯函数用例随新契约走
// （agentId == null 即待重选判据，不再有 source 字段）。

/** deps 替身：会话默认带顶层 agentId（load 直接解构）；智能体两层默认都查不到（null）。 */
function makeDeps(overrides: {
    sessionResult?: {ok: true; value: unknown} | {ok: false; error: AppError};
    fromProjectResult?: {ok: true; value: unknown};
    fromGlobalResult?: {ok: true; value: unknown};
    modelResult?: {ok: true; value: unknown} | {ok: false; error: AppError};
    providerResult?: {ok: true; value: unknown};
} = {}) {
    const sessionQueryById = jest.fn(() => overrides.sessionResult ?? Result.ok({id: 'sess-1', agentId: 'agent-a'}));
    const queryAgentFromProject = jest.fn(() => overrides.fromProjectResult ?? Result.ok(null));
    const queryAgentFromGlobal = jest.fn(() => overrides.fromGlobalResult ?? Result.ok(null));
    // 缺省 = 会话没有可用模型（AGENT_MODEL_NOT_SET 已知失败）→ load 折「未选择模型」文案。
    const queryBySession = jest.fn(() => overrides.modelResult ?? Result.err(new AppError('AGENT_MODEL_NOT_SET', {detail: 'no model'})));
    const providerQueryById = jest.fn(() => overrides.providerResult ?? Result.ok(null));
    const deps = {
        sessionService: {queryById: sessionQueryById},
        agents: {queryAgentFromProject, queryAgentFromGlobal},
        models: {queryBySession},
        providers: {queryById: providerQueryById},
    } as never;
    return {deps, sessionQueryById, queryAgentFromProject, queryAgentFromGlobal, queryBySession, providerQueryById};
}

describe('ChatAgentMeta.load（壳侧编排形态）', () => {
    it('session 引用解析出智能体名；无模型 pin → 文案「未选择模型」，tokenLabel 槽位本侧填空串', async () => {
        const d = makeDeps({fromProjectResult: {ok: true, value: {name: '会话引用助手'}}});
        const loaded = await ChatAgentMeta.load(d.deps, 'proj-1', 'sess-1');
        expect(d.sessionQueryById).toHaveBeenCalledWith('sess-1');
        expect(d.queryAgentFromProject).toHaveBeenCalledWith('proj-1', 'agent-a');
        // 项目层命中 → 全局层不再查（两层解析的优先序）。
        expect(d.queryAgentFromGlobal).not.toHaveBeenCalled();
        if (!loaded.ok) throw loaded.error;
        expect(loaded.value).toEqual({
            agentId: 'agent-a',
            agentName: '会话引用助手',
            modelLabel: coreT({key: 'ui.chat.no_model_selected'}),
            tokenLabel: '',
        });
    });

    it('项目层查不到智能体：全局层兜底解析', async () => {
        const d = makeDeps({fromGlobalResult: {ok: true, value: {name: '全局助手'}}});
        const loaded = await ChatAgentMeta.load(d.deps, 'proj-1', 'sess-1');
        expect(d.queryAgentFromGlobal).toHaveBeenCalledWith('agent-a');
        if (!loaded.ok) throw loaded.error;
        expect(loaded.value.agentName).toBe('全局助手');
        expect(loaded.value.agentId).toBe('agent-a');
    });

    it('queryBySession 命中启用模型 → 服务商/模型名拼接（pin 优先于会话覆盖的取舍在核心解析）', async () => {
        const d = makeDeps({
            fromProjectResult: {ok: true, value: {name: '助手', model: 'model-pin'}},
            modelResult: {ok: true, value: {id: 'model-pin', providerId: 'p1', modelName: 'gpt-x', enabled: true}},
            providerResult: {ok: true, value: {displayName: '网关'}},
        });
        const loaded = await ChatAgentMeta.load(d.deps, 'proj-1', 'sess-1');
        // 模型解析单口收在 queryBySession（会话现在该用的模型）；命中后查服务商拼标签。
        expect(d.queryBySession).toHaveBeenCalledWith('sess-1');
        expect(d.providerQueryById).toHaveBeenCalledWith('p1');
        if (!loaded.ok) throw loaded.error;
        expect(loaded.value.modelLabel).toBe(ModelDisplayName.format('网关', 'gpt-x'));
    });

    it('解析出的模型已禁用：文案「模型不存在」，不再查服务商', async () => {
        const d = makeDeps({
            fromProjectResult: {ok: true, value: {name: '助手', model: 'model-pin'}},
            modelResult: {ok: true, value: {id: 'model-pin', providerId: 'p1', modelName: 'gpt-x', enabled: false}},
        });
        const loaded = await ChatAgentMeta.load(d.deps, 'proj-1', 'sess-1');
        expect(d.providerQueryById).not.toHaveBeenCalled();
        if (!loaded.ok) throw loaded.error;
        expect(loaded.value.modelLabel).toBe(coreT({key: 'ui.provider.model_missing'}));
    });

    it('智能体已删（两层都查不到）：归一为待重选态（agentId null），isDeleted 为 true 且不锁定', async () => {
        const d = makeDeps();
        const loaded = await ChatAgentMeta.load(d.deps, 'proj-1', 'sess-1');
        if (!loaded.ok) throw loaded.error;
        const meta = loaded.value;
        expect(meta.agentId).toBeNull();
        expect(meta.agentName).toBe(coreT({key: 'ui.session.agent_unconfigured'}));
        expect(meta.modelLabel).toBe('—');
        // 待重选判据：已加载且 agentId null → 可弹 picker 重选。
        expect(ChatAgentMeta.isDeleted(meta)).toBe(true);
        expect(ChatAgentMeta.isLocked(meta)).toBe(false);
    });
});

// ── au/C-orch-2（cr-fix-spec 条目 9，方向 b）：错误归一口径 ─────────────────
// 已知失败沿 Result.err 原样透传，由调用方走「锁定 + 错误文案」报错态——
// 错误成因绝不冒充「已被删除」。
describe('ChatAgentMeta.load 错误通道（au/C-orch-2）', () => {
    it('会话查询失败沿 Result.err 原样透传——调用方 meta 停 undefined，锁定且不可弹重选', async () => {
        const d = makeDeps({sessionResult: {ok: false, error: new AppError('CHAT_INVALID_ARGUMENT', {detail: 'session 配置缺失'})}});
        const loaded = await ChatAgentMeta.load(d.deps, 'proj-1', 'sess-1');
        expect(loaded.ok).toBe(false);
        if (!loaded.ok) {
            expect(loaded.error).toBeInstanceOf(AppError);
        }
        // 调用方按 !ok 收口后 meta 保持 undefined：未加载锁定态，绝无「已删待重选」语义。
        expect(ChatAgentMeta.isDeleted(undefined)).toBe(false);
        expect(ChatAgentMeta.isLocked(undefined)).toBe(true);
    });

    it('会话不存在：CHAT_NOT_FOUND 走错误通道，不冒充「已删」', async () => {
        const d = makeDeps({sessionResult: {ok: true, value: null}});
        const loaded = await ChatAgentMeta.load(d.deps, 'proj-1', 'sess-1');
        expect(loaded.ok).toBe(false);
        if (!loaded.ok) {
            expect(loaded.error).toBeInstanceOf(AppError);
        }
        expect(ChatAgentMeta.isDeleted(undefined)).toBe(false);
    });
});

// ── session-agent-locked-after-delete：isLocked / isModelLocked 拆分 ──
// none 态（绑定的智能体已被删除）下智能体卡放开为「待重选」，模型卡维持锁定，
// 避免删除智能体后引用它的会话被锁死无法切换。
describe('isLocked / isModelLocked 拆分（none 态智能体卡放开待重选）', () => {
    const loadedMeta: ChatAgentMetaContract = {agentId: 'agent-a', agentName: 'Alpha', modelLabel: 'Model-1', tokenLabel: ''};
    // loadChatAgentMeta 在 agent 解析失败时归一回填的 none meta（agentId null）
    const deletedMeta: ChatAgentMetaContract = {agentId: null, agentName: '未配置 Agent', modelLabel: '—', tokenLabel: ''};

    it('isLocked：仅 meta 未加载时锁定，none 态放开为待重选', () => {
        // meta 还没加载出来 → 锁定，避免加载中误触
        expect(ChatAgentMeta.isLocked(undefined)).toBe(true);
        // 智能体已被删除（none）→ 不再锁死，可点击弹 picker 重选
        expect(ChatAgentMeta.isLocked(deletedMeta)).toBe(false);
        expect(ChatAgentMeta.isLocked(loadedMeta)).toBe(false);
    });

    it('isModelLocked：meta 空或智能体已删（agentId null）时锁定，智能体在则放开', () => {
        expect(ChatAgentMeta.isModelLocked(undefined)).toBe(true);
        // 智能体没了，pin 的模型无从解析 → 模型卡仍锁，重选智能体后自然解锁
        expect(ChatAgentMeta.isModelLocked(deletedMeta)).toBe(true);
        expect(ChatAgentMeta.isModelLocked(loadedMeta)).toBe(false);
    });

    it('isDeleted：仅已加载且 agentId 为 null 时为 true（待重选判据）', () => {
        // meta 未加载时不能断言「已删」，返回 false
        expect(ChatAgentMeta.isDeleted(undefined)).toBe(false);
        expect(ChatAgentMeta.isDeleted(deletedMeta)).toBe(true);
        expect(ChatAgentMeta.isDeleted(loadedMeta)).toBe(false);
    });
});