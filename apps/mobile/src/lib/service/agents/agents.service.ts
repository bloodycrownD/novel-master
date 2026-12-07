/**
 * 智能体域服务：空白智能体创建、选择器行数据与选中写入、当前智能体显示名、
 * YAML 导入导出、内置工具名单探针。registry / state / providers / providerModels
 * 经手机端窄句柄露出（成员 = 界面与 hooks 实际调用过的核心方法并集，界面拿不到
 * 核心服务对象）；其余成员是带手机侧编排的闭包。
 */
import {BuiltinTools, ToolRegistry} from '@novel-master/core';
import {AgentRunShared, AgentDefinitionValidator, AgentYamlCodec} from '@novel-master/core/agent';
import type {AgentDefinition, AgentRegistryService} from '@novel-master/core/agent';
import {Errors} from '@novel-master/core/common';
import type {PersistentState} from '@novel-master/core';
import {Result, type AppError} from '@novel-master/core/errors';
import type {ProviderListItem, ProviderModelService, ProviderService, SavedModel} from '@novel-master/core/provider';
import type {SessionService} from '@novel-master/core/chat';
import {AgentEditorState, type AgentMode} from '@/lib/logic/agents/agent-editor-state';
import {AllocateAgentDisplayName} from '@/lib/logic/agents/allocate-agent-display-name';
import {YamlDocumentManager} from '@/lib/manager/yaml-document.manager';

export interface AgentsServiceDeps {
    readonly registry: AgentRegistryService;
    readonly state: PersistentState;
    readonly sessions: SessionService;
    readonly providers: ProviderService;
    readonly providerModels: ProviderModelService;
}

export type AgentsService = ReturnType<typeof createAgentsService>;

// 窄句柄类型不出模块导出（消费方一律经 AgentsService / ServiceSet 取形状），只在本文件标注返回成员。
interface AgentRegistryHandle {
    /** 合并两层后的身份列表（仅 valid 文件；`general` 固定首位）。 */
    listAgentIds(projectId?: string): Promise<readonly string[]>;
    /** 按身份解析定义：项目层优先，未命中或 invalid 回落全局层；projectId 缺省只解析全局层。 */
    get(projectId: string | undefined, agentId: string): Promise<Result<AgentDefinition, AppError>>;
    /** 全局层 YAML wire（解析不校验 schema，供管理页健康检查）；缺失 → null。 */
    getRawWire(agentId: string): Promise<unknown | null>;
    /** 全局层写入；schema / 校验 / 同层展示名撞名等域校验失败收 `Result.err`。 */
    upsert(agentId: string, def: AgentDefinition, options?: {registeredToolNames?: readonly string[]}): Promise<Result<void, AppError>>;
    /** 删除指定 agent 定义文件；projectId 给定删项目层文件，缺省删全局层。 */
    delete(agentId: string, projectId?: string): Promise<Result<void, AppError>>;
}

/** 工作区指针的手机端窄句柄：列表页解析工作区模型标签用的读口（当前模型指针）。 */
interface AgentStateHandle {
    getCurrentModelId(): Promise<Result<string | undefined, AppError>>;
}

/** 服务商清单的手机端窄句柄：编辑器表单装载服务商下拉用的读口。 */
interface AgentProvidersHandle {
    list(): Promise<Result<ProviderListItem[], AppError>>;
}

/** 可选模型清单的手机端窄句柄：编辑器表单装载「专属模型」下拉用的读口。 */
interface AgentProviderModelsHandle {
    selectableList(providerId: string): Promise<Result<SavedModel[], AppError>>;
}

export interface AgentPickerRow {
    readonly agentId: string;
    readonly label: string;
}

type AgentPickerRows = {
    rows: AgentPickerRow[];
    currentId: string | undefined;
};

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；ServiceFactory 是唯一调用方，内联会把域装配搬进工厂
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export function createAgentsService(deps: AgentsServiceDeps) {
    const {registry, state, sessions, providers, providerModels} = deps;

    /**
     * Creates blank agent in registry; returns new agentId（已知失败沿
     * `Result.err` 上行，四期门⑦；屏幕按 Err 分支 toast）。
     *
     * `mode` 传入时作为新定义的默认作用域直接落库（主 tab → "primary"、
     * 子 tab → "subagent"）；不传则维持既有行为（缺省 all，双侧可见）。
     */
    // nm-style: keep-local — 2 参 + 模板默认值的签名单行化超 80 列
    async function createBlank(mode?: AgentMode, id = `agent-${Date.now()}`): Promise<Result<string, AppError>> {
        const ids = await registry.listAgentIds();
        const slots = [];
        for (const id of ids) {
            const def = await registry.get(undefined, id);
            slots.push(def.ok ? {id, name: def.value.name} : {id, name: id});
        }
        const name = AllocateAgentDisplayName.allocate(slots);
        const definition = {name, ...(mode != null ? {mode} : {}), runtime: {maxSteps: 20}, prompts: AgentEditorState.layoutFromFormInput(AgentEditorState.createDefaultAgentEditorPrompts())};
        const saved = await registry.upsert(id, definition);
        if (!saved.ok) return Result.err(saved.error);
        return Result.ok(id);
    }

    async function loadAgentRows(): Promise<AgentPickerRow[]> {
        const ids = await registry.listAgentIds();
        const rows: AgentPickerRow[] = [];
        for (const agentId of ids) {
            let label = agentId;
            const def = await registry.get(undefined, agentId);
            if (def.ok) {
                if (def.value.mode === 'subagent') {
                    continue;
                }
                label = def.value.name?.trim() || agentId;
            }
            rows.push({agentId, label});
        }
        return rows;
    }

    /** 失败沿 `Result.err` 接力（错误通道迁移四期），调用方弹窗 formatError 收口。 */
    async function loadRows(): Promise<Result<AgentPickerRows, AppError>> {
        const explicitId = await state.getCurrentAgentId();
        if (!explicitId.ok) return Result.err(explicitId.error);
        const currentId = explicitId.value ?? undefined;
        const rows = await loadAgentRows();
        return Result.ok({rows, currentId});
    }

    function isRowSelected(agentId: string, index: number, currentId: string | undefined): boolean {
        return agentId === currentId || (!currentId && index === 0);
    }

    /** Persists workspace current agent pointer. */
    async function selectWorkspace(agentId: string): Promise<void> {
        await state.setCurrentAgentId(agentId);
    }

    /**
     * 加载会话级 agent picker 行数据。
     *
     * 会话始终独立持有 agentId（core 已移除 workspace 回退层），
     * currentId 直接取 `sessionConfig.agentId`。
     * 失败沿 `Result.err` 接力（错误通道迁移四期），调用方弹窗 formatError 收口。
     */
    async function loadSessionRows(sessionId: string): Promise<Result<AgentPickerRows, AppError>> {
        const sessionConfig = await sessions.getSessionAgentConfig(sessionId);
        if (!sessionConfig.ok) return Result.err(sessionConfig.error);
        const currentId = sessionConfig.value.agentId;
        const rows = await loadAgentRows();
        return Result.ok({rows, currentId});
    }

    /**
     * 写入会话级 agent 引用（session.agentId）。
     *
     * 与 {@link selectWorkspace} 不同：这里只替换单个会话的 agentId，
     * 不动 workspace 全局指针。
     */
    async function selectSession(sessionId: string, agentId: string): Promise<void> {
        await sessions.updateSessionAgentConfig(sessionId, {
            agentId,
        });
    }

    /**
     * Display name for current agent; falls back to id or em dash when unset.
     * 已知失败与缺省同收「—」占位（错误通道迁移四期：resolve 沿 Result 回传，
     * 未知异常仍由调用方 refreshAgentLabel 的 catch 收口）。
     */
    async function currentDisplayLabel(): Promise<string> {
        const resolved = await AgentRunShared.resolveCurrentId({state, agentRegistry: registry, sessions});
        if (!resolved.ok) {
            return '—';
        }
        const agentId = resolved.value;
        if (agentId == null || agentId === '') {
            return '—';
        }
        const def = await registry.get(undefined, agentId);
        if (!def.ok) {
            return agentId;
        }
        const name = def.value.name?.trim();
        return name !== '' && name != null ? name : agentId;
    }

    /** 失败沿 Result 接力（与 importYaml 同口径）：registry 已知失败与选择器 / 写文件的平台异常都归一成带「YAML」前缀的错误。 */
    async function exportYaml(agentId: string): Promise<Result<'saved' | 'cancelled', Error>> {
        try {
            const def = await registry.get(undefined, agentId);
            if (!def.ok) {
                return Result.err(Errors.normalizeYaml(def.error, {key: 'error.agent.yaml_export_failed'}));
            }
            const encoded = AgentYamlCodec.encode(def.value);
            if (!encoded.ok) {
                return Result.err(Errors.normalizeYaml(encoded.error, {key: 'error.agent.yaml_export_failed'}));
            }
            return Result.ok(await YamlDocumentManager.exportWithDialog(encoded.value, `${agentId}.agent.yaml`));
        } catch (error) {
            return Result.err(Errors.normalizeYaml(error, {key: 'error.agent.yaml_export_failed'}));
        }
    }

    /** 校验失败套「YAML 无效」前缀沿 Result 接力；decode/upsert 的平台异常归一后同走 Result.err。 */
    async function importYaml(agentId: string): Promise<Result<void, Error>> {
        return YamlDocumentManager.importWithDialog(async yaml => {
            try {
                const decoded = AgentYamlCodec.decode(yaml);
                if (!decoded.ok) {
                    return Result.err(Errors.normalizeYaml(decoded.error, {key: 'error.agent.yaml_invalid'}));
                }
                const def = decoded.value;
                const toolNames = builtinToolNames();
                const validation = await AgentDefinitionValidator.validate(def, {registeredToolNames: toolNames});
                if (!validation.ok) {
                    return Result.err(Errors.normalizeYaml(validation.error, {key: 'error.agent.yaml_invalid'}));
                }
                const saved = await registry.upsert(agentId, def, {registeredToolNames: toolNames});
                if (!saved.ok) {
                    return Result.err(Errors.normalizeYaml(saved.error, {key: 'error.agent.yaml_invalid'}));
                }
                return Result.ok(undefined);
            } catch (error) {
                return Result.err(Errors.normalizeYaml(error, {key: 'error.agent.yaml_invalid'}));
            }
        });
    }

    /** 内置工具名单探针：同序 new ToolRegistry + BuiltinTools.register + list（与旧界面内联写法逐字一致，返回值不变）。 */
    function builtinToolNames(): string[] {
        const probe = new ToolRegistry();
        BuiltinTools.register(probe);
        return probe.list();
    }

    const registryHandle: AgentRegistryHandle = {
        listAgentIds: projectId => registry.listAgentIds(projectId),
        get: (projectId, agentId) => registry.get(projectId, agentId),
        getRawWire: agentId => registry.getRawWire(agentId),
        upsert: (agentId, def, options) => registry.upsert(agentId, def, options),
        delete: (agentId, projectId) => registry.delete(agentId, projectId),
    };
    const stateHandle: AgentStateHandle = {getCurrentModelId: () => state.getCurrentModelId()};
    const providersHandle: AgentProvidersHandle = {list: () => providers.list()};
    const providerModelsHandle: AgentProviderModelsHandle = {selectableList: providerId => providerModels.selectableList(providerId)};

    return {
        registry: registryHandle,
        state: stateHandle,
        providers: providersHandle,
        providerModels: providerModelsHandle,
        builtinToolNames,
        createBlank,
        picker: {loadRows, loadSessionRows, selectWorkspace, selectSession, isRowSelected},
        currentDisplayLabel,
        exportYaml,
        importYaml,
    };
}
