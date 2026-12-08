/**
 * 智能体域服务实现：空白智能体创建、选择器行数据与选中写入、当前智能体显示名、
 * YAML 导入导出、内置工具名单探针、存储配置有效性转调面（健康判定 / 默认定义
 * 构建 / 失效文案，核心包 agentStoredConfigService 的同名直通）。方法面与随迁
 * 类型见 `../port/agents.port.ts`。
 */
import {agentRulesService, agentStoredConfigService} from '@novel-master/core/service/agent';
import {Errors} from '@novel-master/core/common';
import {Result, type AppError} from '@novel-master/core/common';
import {AgentEditorState} from '@/lib/logic/agents/agent-editor-state';
import type {AgentMode} from '@/lib/model/agents/agent-editor-form';
import {AllocateAgentDisplayName} from '@/lib/logic/agents/allocate-agent-display-name';
import {YamlDocumentManager} from '@/lib/manager/yaml-document.manager';
import type {AgentPickerRow, AgentPickerRows, AgentProviderModelsHandle, AgentProvidersHandle, AgentRegistryHandle, AgentStateHandle, AgentsService, AgentsServiceDeps} from '../port/agents.port';

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；ServiceFactory 是唯一调用方，内联会把域装配搬进工厂
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export function createAgentsService(deps: AgentsServiceDeps): AgentsService {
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
        const resolved = await agentRulesService.resolveCurrentId({state, agentRegistry: registry, sessions});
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
            const encoded = agentRulesService.encodeYaml(def.value);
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
                const decoded = agentRulesService.decodeYaml(yaml);
                if (!decoded.ok) {
                    return Result.err(Errors.normalizeYaml(decoded.error, {key: 'error.agent.yaml_invalid'}));
                }
                const def = decoded.value;
                const toolNames = builtinToolNames();
                const validation = await agentRulesService.validateDefinition(def, {registeredToolNames: toolNames});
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

    /** 内置工具名单探针：agentRulesService 同序装配内置表 + list，返回值不变。 */
    function builtinToolNames(): string[] {
        return agentRulesService.builtinToolNames();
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
        // 存储配置有效性五件：核心包无状态转调面的同名直通（文案表原引用转出），界面经注册表取用。
        storedConfigHealth: raw => agentStoredConfigService.storedConfigHealth(raw),
        buildDefaultAgentDefinition: name => agentStoredConfigService.buildDefaultAgentDefinition(name),
        storedConfigInvalidReason: code => agentStoredConfigService.storedConfigInvalidReason(code),
        storedConfigLabels: agentStoredConfigService.storedConfigLabels,
        agentListLabels: agentStoredConfigService.agentListLabels,
        picker: {loadRows, loadSessionRows, selectWorkspace, selectSession, isRowSelected},
        currentDisplayLabel,
        exportYaml,
        importYaml,
    };
}
