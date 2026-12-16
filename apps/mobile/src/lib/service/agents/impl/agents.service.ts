/**
 * 智能体域服务实现：空白智能体创建、YAML 导入导出、选择器行、当前智能体显示名的
 * 业务编排已收进核心（R1，§一表 6）：createBlank / exportYaml / importYaml / pickerRows
 * 与 assessStoredConfig / storedConfigLabels / defaultDefinition / validatePromptLayout
 * 一行转调 agentsRepository 的 core AgentRegistryService；另存/选择对话框是平台能力随导出导入
 * 壳保留，红线 R8 的「YAML 无效」/「YAML 导出失败」前缀映射留在本层（宿主自译）。
 * 方法面与随迁类型见 `../port/agents.port.ts`。
 */
import {Errors} from '@novel-master/core/common';
import {Result, type AppError} from '@novel-master/core/common';
import {CoreServices} from '@novel-master/core/registry';
import type {AgentRegistryService} from '@novel-master/core/service/agent';
import {Container} from '@/lib/container';
import type {AgentMode} from '@/lib/model/agents/agent-editor-form';
import type {AgentPickerRows, AgentProviderModelsHandle, AgentProvidersHandle, AgentRegistryHandle, AgentStateHandle, AgentsService} from '../port/agents.port';

export class AgentsServiceImpl implements AgentsService {
    // 依赖全部取值属性：agentsRepository 走登记行，state/sessions/coreProviders/providerModels/yamlDocumentManager 走条目，调用时才查登记表。
    private get agentsRepository() {
        return Container.get('agentsRepository');
    }
    // 条目 state / providerModels 与公开成员 state / providerModels 撞名，内部取值属性用 Store 后缀。
    private get stateStore() {
        return Container.get('state');
    }
    private get sessions() {
        return Container.get('sessions');
    }
    private get coreProviders() {
        return Container.get('coreProviders');
    }
    private get providerModelsStore() {
        return Container.get('providerModels');
    }
    private get yamlDocumentManager() {
        return Container.get('yamlDocumentManager');
    }
    /** core agentRules 行（当前智能体 id 解析缝 `AgentRunShared.resolveCurrentId`：core 单例不进 impl import 面，经行取）。 */
    private get AgentRulesCoreService() {
        return CoreServices.get('agentRulesService');
    }

    readonly registry: AgentRegistryHandle = {
        listAgentIds: projectId => this.agentsRepository.listAgentIds(projectId),
        get: (projectId, agentId) => this.agentsRepository.get(projectId, agentId),
        getRawWire: agentId => this.agentsRepository.getRawWire(agentId),
        upsert: (agentId, def) => this.agentsRepository.upsert(agentId, def),
        delete: (agentId, projectId) => this.agentsRepository.delete(agentId, projectId),
    };
    readonly state: AgentStateHandle = {getCurrentModelId: () => this.stateStore.getCurrentModelId()};
    readonly providers: AgentProvidersHandle = {list: () => this.coreProviders.list()};
    readonly providerModels: AgentProviderModelsHandle = {selectableList: providerId => this.providerModelsStore.selectableList(providerId)};
    readonly assessStoredConfig: AgentRegistryService['assessStoredConfig'] = definition => this.agentsRepository.assessStoredConfig(definition);
    readonly storedConfigLabels: AgentRegistryService['storedConfigLabels'] = () => this.agentsRepository.storedConfigLabels();
    readonly defaultDefinition: AgentRegistryService['defaultDefinition'] = preservedName => this.agentsRepository.defaultDefinition(preservedName);
    readonly validatePromptLayout: AgentRegistryService['validatePromptLayout'] = layout => this.agentsRepository.validatePromptLayout(layout);
    readonly picker: AgentsService['picker'] = {
        // 行数据走核心 pickerRows 编排（subagent 不进选择器、坏文件 label 回退文件名，
        // 红线 R9）；currentId 是宿主指针，由本层拼装。
        loadRows: async (): Promise<Result<AgentPickerRows, AppError>> => {
            const explicitId = await this.stateStore.getCurrentAgentId();
            if (!explicitId.ok) return Result.err(explicitId.error);
            const picked = await this.agentsRepository.pickerRows();
            if (!picked.ok) return Result.err(picked.error);
            return Result.ok({rows: [...picked.value], currentId: explicitId.value ?? undefined});
        },
        // 会话始终独立持有 agentId（core 已移除 workspace 回退层），currentId 直接取 sessionConfig.agentId。
        loadSessionRows: async (sessionId): Promise<Result<AgentPickerRows, AppError>> => {
            const sessionConfig = await this.sessions.getSessionAgentConfig(sessionId);
            if (!sessionConfig.ok) return Result.err(sessionConfig.error);
            const picked = await this.agentsRepository.pickerRows();
            if (!picked.ok) return Result.err(picked.error);
            return Result.ok({rows: [...picked.value], currentId: sessionConfig.value.agentId});
        },
        // Persists workspace current agent pointer.
        selectWorkspace: async agentId => {
            await this.stateStore.setCurrentAgentId(agentId);
        },
        // 与 selectWorkspace 不同：只替换单个会话的 agentId，不动 workspace 全局指针。
        selectSession: async (sessionId, agentId) => {
            const current = await this.sessions.getSessionAgentConfig(sessionId);
            if (current.ok) {
                await this.sessions.setSessionAgentConfig(sessionId, {agentId, modelId: current.value.modelId});
            }
        },
        // 空指针回退首行（会话/工作区无选中时默认第一条）；行为与原工厂形态逐字一致。
        isRowSelected: (agentId, index, currentId) => agentId === currentId || (!currentId && index === 0),
    };

    /**
     * 创建空白智能体，返回新 agentId（已知失败沿 `Result.err` 上行，四期门⑦；
     * 屏幕按 Err 分支 toast）。身份（`agent-${Date.now()}`）、起名去重与默认模板
     * （`maxSteps: 20` + 空 persist/dynamic，红线 R9）由核心 createBlank 编排给出；
     * `mode` 传入时作为新定义的默认作用域直接落库（主 tab → "primary"、
     * 子 tab → "subagent"）；不传则维持既有行为（缺省 all，双侧可见）。
     */
    async createBlank(mode?: AgentMode): Promise<Result<string, AppError>> {
        const created = await this.agentsRepository.createBlank({mode});
        if (!created.ok) return Result.err(created.error);
        return Result.ok(created.value.agentId);
    }

    /**
     * Display name for current agent; falls back to id or em dash when unset.
     * 已知失败与缺省同收「—」占位（错误通道迁移四期：resolve 沿 Result 回传，
     * 未知异常仍由调用方 refreshAgentLabel 的 catch 收口）。
     */
    async currentDisplayLabel(): Promise<string> {
        // 当前智能体 id 解析经核心行 agentRules 的 resolveCurrentId 缝（对象装配：core 单例改行）；本体依赖已收类内取值属性（拍板②），签名只剩数据参数。
        const resolved = await this.AgentRulesCoreService.resolveCurrentId();
        if (!resolved.ok) {
            return '—';
        }
        const agentId = resolved.value;
        if (agentId == null || agentId === '') {
            return '—';
        }
        const def = await this.agentsRepository.get(undefined, agentId);
        if (!def.ok) {
            return agentId;
        }
        const name = def.value.name?.trim();
        return name !== '' && name != null ? name : agentId;
    }

    /** 失败沿 Result 接力（与 importYaml 同口径）：registry 已知失败与另存框的平台异常都归一成带「YAML」前缀的错误；yaml 与文件名由核心 exportYaml 编排给出。 */
    async exportYaml(agentId: string): Promise<Result<'saved' | 'cancelled', Error>> {
        try {
            const doc = await this.agentsRepository.exportYaml(agentId);
            if (!doc.ok) {
                return Result.err(Errors.normalizeYaml(doc.error, {key: 'error.agent.yaml_export_failed'}));
            }
            return Result.ok(await this.yamlDocumentManager.exportWithDialog(doc.value.yaml, doc.value.fileName));
        } catch (error) {
            return Result.err(Errors.normalizeYaml(error, {key: 'error.agent.yaml_export_failed'}));
        }
    }

    /** decode / 写入门禁校验 / upsert 落盘都进核心 importYaml；校验失败套「YAML 无效」前缀沿 Result 接力，选择框的平台异常归一后同走 Result.err。 */
    async importYaml(agentId: string): Promise<Result<void, Error>> {
        return this.yamlDocumentManager.importWithDialog(async yaml => {
            try {
                const imported = await this.agentsRepository.importYaml({agentId, yaml});
                if (!imported.ok) {
                    return Result.err(Errors.normalizeYaml(imported.error, {key: 'error.agent.yaml_invalid'}));
                }
                return Result.ok(undefined);
            } catch (error) {
                return Result.err(Errors.normalizeYaml(error, {key: 'error.agent.yaml_invalid'}));
            }
        });
    }
}
