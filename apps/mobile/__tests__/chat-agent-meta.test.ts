import {describe, expect, it, jest} from '@jest/globals';
import {agentStoredConfigService} from '@novel-master/core/service/agent';
import {AppError} from '@novel-master/core/common';
import {ChatAgentMeta} from '@/lib/logic/chat/chat-agent-meta';

const globalDefinition = agentStoredConfigService.buildDefaultAgentDefinition('全局助手');

// core 移除 workspace 回退层后，SessionAgentConfig = { agentId, modelId? }。
const DEFAULT_SESSION_CONFIG = {agentId: 'default'};

function mockRuntime(overrides: {
    agentConfig?: {
        mode: 'follow' | 'custom';
    };
    currentAgentId?: string;
    currentModelId?: string;
    sessionAgentConfig?: {agentId: string; modelId?: string};
    sessionAgentDefinition?: typeof globalDefinition;
}) {
    const {
        agentConfig = {mode: 'follow'},
        currentAgentId = 'default',
        currentModelId = 'openai:gpt-4',
        sessionAgentConfig = DEFAULT_SESSION_CONFIG,
        sessionAgentDefinition = agentStoredConfigService.buildDefaultAgentDefinition('会话引用助手'),
    } = overrides;
    return {
        state: {
            getCurrentAgentId: jest.fn(async () => currentAgentId),
            getCurrentModelId: jest.fn(async () => currentModelId),
        },
        agentRegistry: {
            listAgentIds: jest.fn(async () => [currentAgentId]),
            // core 解析链用 sessionConfig.agentId 直接取 registry（错误通道迁移后走
            // Result 通道），这里统一兜底包成 ok；vfs 统一路径重构后签名是
            // get(projectId, agentId)（项目层覆盖全局层），解析链显式传 projectId。
            get: jest.fn(async (_projectId: string | undefined, id: string) => ({
                ok: true as const,
                value: id === 'session-agent-x' ? sessionAgentDefinition : globalDefinition,
            })),
        },
        projects: {
            getAgentConfig: jest.fn(async () => agentConfig),
        },
        sessions: {
            // 错误通道迁移后 getSessionAgentConfig 走 Result 通道（core/生产侧 `!ok` 即 throw）。
            getSessionAgentConfig: jest.fn(async () => ({
                ok: true as const,
                value: sessionAgentConfig,
            })),
            updateSessionAgentConfig: jest.fn(async () => sessionAgentConfig),
        },
        providerModels: {
            resolveDisplayLabel: jest.fn(async () => 'GPT-4'),
        },
    };
}

jest.mock('@/lib/logic/providers/model-display-label', () => {
    // 展示层解析结构化三态（模型启用开关）：resolve 永远 ok、不回退裸 UUID；
    // text() 负责关闭态「（已关闭）」后缀（桩里原样返回 label 即可）。
    const resolve = jest.fn(async () => ({label: 'GPT-4', enabled: true, exists: true}));
    return {ModelDisplayLabel: {resolve, text: (resolved: {label: string}) => resolved.label}};
});

describe('loadChatAgentMeta', () => {
    it('project follow + session.agentId → session，展示会话引用 Agent 名称', async () => {
        const loaded = await ChatAgentMeta.load(
            mockRuntime({
                agentConfig: {mode: 'follow'},
                sessionAgentConfig: {agentId: 'default'},
            }) as never,
            'proj-1',
            'sess-1',
        );
        if (!loaded.ok) throw loaded.error;
        const meta = loaded.value;
        expect(meta.source).toBe('session');
        expect(meta.agentName).toBe('全局助手');
        expect(meta.agentId).toBe('default');
        // 无 agent pin、session 未带 modelId → session（默认跟随会话）
        expect(meta.modelSource).toBe('session');
    });

    it('modelSource=agent-pin：agent definition 自带 model 压制一切', async () => {
        const pinned = agentStoredConfigService.buildDefaultAgentDefinition('带 pin 助手');
        pinned.model = 'openai:pinned-model';
        const loaded = await ChatAgentMeta.load(
            mockRuntime({
                agentConfig: {mode: 'follow'},
                currentAgentId: 'pinned-agent',
                sessionAgentDefinition: pinned,
                // 即便 session 带 modelId，agent pin 仍优先
                sessionAgentConfig: {
                    agentId: 'session-agent-x',
                    modelId: 'openai:session-override',
                },
            }) as never,
            'proj-1',
            'sess-1',
        );
        if (!loaded.ok) throw loaded.error;
        expect(loaded.value.hasDedicatedModel).toBe(true);
        expect(loaded.value.modelSource).toBe('agent-pin');
    });

    it('T-C1：resolveAgentForProject 与 getSessionAgentConfig 并行发起，输出与串行版等价', async () => {
        // 受控 getSessionAgentConfig：挂起时不 resolve。resolveAgentForProject
        // 内部第一步就是它——挂起即 resolveAgentForProject 不可能完成；
        // 此时若外层那次 getSessionAgentConfig 也已发起（共 2 次调用），
        // 即证明两路并行（串行版会等 resolveAgentForProject 完成后才发起
        // 外层调用，此刻只会是 1 次）。
        let resolveConfig!: (value: {
            ok: true;
            value: {agentId: string; modelId?: string};
        }) => void;
        const configPromise = new Promise<{
            ok: true;
            value: {agentId: string; modelId?: string};
        }>(resolve => {
            resolveConfig = resolve;
        });
        const runtime: any = mockRuntime({
            sessionAgentConfig: {agentId: 'default', modelId: 'openai:gpt-4'},
        });
        runtime.sessions.getSessionAgentConfig = jest.fn(() => configPromise);

        const metaPromise = ChatAgentMeta.load(runtime, 'proj-1', 'sess-1');
        // flush microtask：让两路查询都推进到挂起的 await。
        await Promise.resolve();
        await Promise.resolve();
        expect(runtime.sessions.getSessionAgentConfig).toHaveBeenCalledTimes(2);

        // 放行后输出与串行版一致：session 来源、agent 名称、savedModelId
        // （session.modelId 兜底）→ 模型标签、modelSource 跟随会话。
        resolveConfig({
            ok: true,
            value: {agentId: 'default', modelId: 'openai:gpt-4'},
        });
        const loaded = await metaPromise;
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
// 「已删待重选」（source='none'）仅覆盖 agent 解析失败成因；ChatError
// 等其它已知失败沿 Result.err 原样透传，由调用方走「锁定 + 错误文案」报错态——
// 错误成因绝不冒充「已被删除」（与 desktop prompt handler 的内层 catch 口径一致）。
describe('loadChatAgentMeta 错误归一口径（au/C-orch-2）', () => {
    it('agent 解析失败（AGENT_REFERENCED_NOT_FOUND）归一 source=none 待重选 meta（既有口径不回归）', async () => {
        const runtime: any = mockRuntime({});
        // registry.get 的已知失败会被 resolveAgentForProject 归一为
        // AGENT_REFERENCED_NOT_FOUND（错误通道迁移后走 Result.err）。
        runtime.agentRegistry.get = jest.fn(async () => ({
            ok: false as const,
            error: new Error('AGENT_NOT_FOUND'),
        }));
        const loaded = await ChatAgentMeta.load(runtime, 'proj-1', 'sess-1');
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
        const runtime: any = mockRuntime({});
        runtime.sessions.getSessionAgentConfig = jest.fn(async () => {
            throw new AppError('CHAT_INVALID_ARGUMENT', {detail: 'session 配置缺失'});
        });
        const loaded = await ChatAgentMeta.load(runtime, 'proj-1', 'sess-1');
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
    const sessionMeta: ChatAgentMeta = {
        source: 'session',
        agentId: 'agent-a',
        agentName: 'Alpha',
        modelLabel: 'Model-1',
        tokenLabel: '',
        hasDedicatedModel: false,
        modelSource: 'session',
    };
    // loadChatAgentMeta 在 agent 解析失败时归一回填的 none meta
    const noneMeta: ChatAgentMeta = {
        source: 'none',
        agentId: undefined,
        agentName: '未配置 Agent',
        modelLabel: '—',
        tokenLabel: '',
        hasDedicatedModel: false,
        modelSource: 'session',
    };
    const pinnedMeta: ChatAgentMeta = {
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
