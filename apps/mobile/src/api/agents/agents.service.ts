/**
 * 智能体在手机端的服务：直接实现核心包的 AgentService 端口并逐个方法薄转发。
 * 手机端多出来的是当前智能体显示名、经系统文件对话框的 YAML 导入导出与选择器行读写。
 *
 * @module api/agents/agents.service
 */
import {Errors, Result, type AppError} from '@novel-master/core/common';
import {Agent, AgentPickerRows, AgentYamlCodec, type AgentDefinition, type AgentLocation, type AgentMode, type AgentPickerRow, type AgentQueryParams, type SessionAgentMeta} from '@novel-master/core/model/agent';
import type {AgentService as CoreAgentPort} from '@novel-master/core/service/agent';
import {CoreServices} from '@novel-master/core/registry';
import {Container} from '@/lib/container';

/** 选择器装载结果：行数据 + 当前选中 id（工作区指针或会话配置）。 */
export type AgentPickerSelection = {
    rows: AgentPickerRow[];
    selectedId?: string;
};

export class AgentsService implements CoreAgentPort {
    private get agentCoreService(): CoreAgentPort {
        return CoreServices.get('agentService');
    }
    private get agentRulesCoreService() {
        return CoreServices.get('agentRulesService');
    }
    private get stateCoreService() {
        return CoreServices.get('persistentStateService');
    }
    private get sessionCoreService() {
        return CoreServices.get('sessionRuntimeService');
    }
    private get yamlDocumentManager() {
        return Container.get('yamlDocumentManager');
    }

    queryByParams(params: AgentQueryParams): Promise<Result<Agent[], AppError>> {
        return this.agentCoreService.queryByParams(params);
    }

    queryMergedByProjectId(projectId?: string): Promise<Result<Agent[], AppError>> {
        return this.agentCoreService.queryMergedByProjectId(projectId);
    }

    getByProjectId(projectId: string | undefined, agentId: string): Promise<Result<AgentDefinition, AppError>> {
        return this.agentCoreService.getByProjectId(projectId, agentId);
    }

    insert(agent: Agent): Promise<Result<void, AppError>> {
        return this.agentCoreService.insert(agent);
    }

    updateByParams(location: AgentLocation, agent: Agent): Promise<Result<void, AppError>> {
        return this.agentCoreService.updateByParams(location, agent);
    }

    deleteByParams(location: AgentLocation): Promise<Result<void, AppError>> {
        return this.agentCoreService.deleteByParams(location);
    }

    createBlank(params?: {mode?: AgentMode}): Promise<Result<{agentId: string; definition: AgentDefinition}, AppError>> {
        return this.agentCoreService.createBlank(params);
    }

    resolveSessionAgentMeta(params: {projectId: string; sessionId: string}): Promise<Result<SessionAgentMeta, AppError>> {
        return this.agentCoreService.resolveSessionAgentMeta(params);
    }

    /** 当前智能体显示名；失败或缺省回退「—」或 id。 */
    async currentDisplayLabel(): Promise<string> {
        const resolved = await this.agentRulesCoreService.resolveCurrentId();
        let label = '—';
        const agentId = resolved.ok ? resolved.value : undefined;
        if (agentId != null && agentId !== '') {
            const def = await this.agentCoreService.getByProjectId(undefined, agentId);
            if (def.ok) {
                const name = def.value.name.trim();
                label = name !== '' ? name : agentId;
            } else {
                label = agentId;
            }
        }
        return label;
    }

    /** 导出 YAML 并弹系统另存为；失败统一带「YAML 导出失败」前缀沿 Result 上行。 */
    async exportYaml(agentId: string): Promise<Result<'saved' | 'cancelled', Error>> {
        try {
            const def = await this.agentCoreService.getByProjectId(undefined, agentId);
            if (def.ok) {
                const encoded = AgentYamlCodec.encode(def.value);
                if (encoded.ok) {
                    return Result.ok(await this.yamlDocumentManager.exportWithDialog(encoded.value, `${agentId}.agent.yaml`));
                }
                return Result.err(Errors.normalizeYaml(encoded.error, {key: 'error.agent.yaml_export_failed'}));
            }
            return Result.err(Errors.normalizeYaml(def.error, {key: 'error.agent.yaml_export_failed'}));
        } catch (error) {
            return Result.err(Errors.normalizeYaml(error, {key: 'error.agent.yaml_export_failed'}));
        }
    }

    /** 选文件导入 YAML 覆盖当前智能体；decode / 写入失败统一带「YAML 无效」前缀沿 Result 上行。 */
    async importYaml(agentId: string): Promise<Result<void, Error>> {
        return this.yamlDocumentManager.importWithDialog(async (yaml): Promise<Result<void, Error>> => {
            try {
                const decoded = AgentYamlCodec.decode(yaml);
                if (decoded.ok) {
                    const saved = await this.agentCoreService.insert(new Agent(agentId, 'global', null, 0, yaml, decoded));
                    if (saved.ok) {
                        return Result.ok(undefined);
                    } else {
                        return Result.err(Errors.normalizeYaml(saved.error, {key: 'error.agent.yaml_invalid'}));
                    }
                }
                return Result.err(Errors.normalizeYaml(decoded.error, {key: 'error.agent.yaml_invalid'}));
            } catch (error) {
                return Result.err(Errors.normalizeYaml(error, {key: 'error.agent.yaml_invalid'}));
            }
        });
    }

    /** 工作区当前智能体选择器行。 */
    async loadPickerRows(): Promise<Result<AgentPickerSelection, AppError>> {
        const explicitId = await this.stateCoreService.getCurrentAgentId();
        if (!explicitId.ok) {
            return Result.err(explicitId.error);
        }
        const picked = await this.queryMergedByProjectId();
        if (!picked.ok) {
            return Result.err(picked.error);
        }
        return Result.ok({rows: AgentPickerRows.from(picked.value), selectedId: explicitId.value ?? undefined});
    }

    /** 会话当前智能体选择器行（currentId 取会话自己的 agentId）。 */
    async loadSessionPickerRows(sessionId: string): Promise<Result<AgentPickerSelection, AppError>> {
        const sessionConfig = await this.sessionCoreService.getSessionAgentConfig(sessionId);
        if (!sessionConfig.ok) {
            return Result.err(sessionConfig.error);
        }
        const picked = await this.queryMergedByProjectId();
        if (!picked.ok) {
            return Result.err(picked.error);
        }
        return Result.ok({rows: AgentPickerRows.from(picked.value), selectedId: sessionConfig.value.agentId});
    }

    async selectWorkspaceAgent(agentId: string): Promise<void> {
        await this.stateCoreService.setCurrentAgentId(agentId);
    }

    async selectSessionAgent(sessionId: string, agentId: string): Promise<void> {
        const current = await this.sessionCoreService.getSessionAgentConfig(sessionId);
        if (current.ok) {
            await this.sessionCoreService.setSessionAgentConfig(sessionId, {agentId, modelId: current.value.modelId});
        }
    }

    /** 空指针回退首行（会话/工作区无选中时默认第一条）。 */
    isPickerRowSelected(agentId: string, index: number, currentId: string | undefined): boolean {
        return agentId === currentId || (!currentId && index === 0);
    }
}
