/**
 * agentsRepository 仓储实现（同层依赖整改：原「runtime agentRegistry 条目直通」落成
 * 真仓储类，行名不变）：core AgentRegistryService 实例经取值属性现取（核心行
 * agentRegistry，与原条目取件链同源——条目即核心行实例），逐成员一行转调，
 * 仓储不持单例。
 *
 * @module lib/repository/agents/impl/agents.repository
 */
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import type {AgentRegistryService} from '@novel-master/core/service/agent';
import type {AgentsRepositoryPort} from '../port/agents.port';

/** agentsRepository 行的仓储类：依赖经取值属性现取（核心行 agentRegistry）。 */
export class AgentsRepository implements AgentsRepository {
    /** core agent 注册编排服务（核心行 agentRegistry）。 */
    private get AgentRegistryCoreService(): CoreRows['agentRegistryManager'] {
        return CoreServices.get('agentRegistryManager');
    }

    /** 合并两层后的身份列表（仅 valid 文件；`general` 固定首位）。（契约类型经索引透传。） */
    listAgentIds(...args: Parameters<AgentRegistryService['listAgentIds']>): ReturnType<AgentRegistryService['listAgentIds']> {
        return this.AgentRegistryCoreService.listAgentIds(...args);
    }

    /** 两层合并清单（全局 ∪ 项目层，项目层按展示名覆盖全局）。（契约类型经索引透传。） */
    list(...args: Parameters<AgentRegistryService['list']>): ReturnType<AgentRegistryService['list']> {
        return this.AgentRegistryCoreService.list(...args);
    }

    /** 按身份（文件名）解析定义：项目层优先，未命中或 invalid 回落全局层。（契约类型经索引透传。） */
    get(...args: Parameters<AgentRegistryService['get']>): ReturnType<AgentRegistryService['get']> {
        return this.AgentRegistryCoreService.get(...args);
    }

    /** 全局层 YAML wire（解析不校验 schema）；缺失 → null。（契约类型经索引透传。） */
    getRawWire(...args: Parameters<AgentRegistryService['getRawWire']>): ReturnType<AgentRegistryService['getRawWire']> {
        return this.AgentRegistryCoreService.getRawWire(...args);
    }

    /** 全局层写入（schema / 校验 / 撞名等域校验失败收 Result.err）。（契约类型经索引透传。） */
    upsert(...args: Parameters<AgentRegistryService['upsert']>): ReturnType<AgentRegistryService['upsert']> {
        return this.AgentRegistryCoreService.upsert(...args);
    }

    /** 全局层 patch 更新：读当前定义 → 合并 → 走 upsert 校验落盘。（契约类型经索引透传。） */
    update(...args: Parameters<AgentRegistryService['update']>): ReturnType<AgentRegistryService['update']> {
        return this.AgentRegistryCoreService.update(...args);
    }

    /** 删除指定 agent 定义文件（不可删门只拒绝 valid 的 general）。（契约类型经索引透传。） */
    delete(...args: Parameters<AgentRegistryService['delete']>): ReturnType<AgentRegistryService['delete']> {
        return this.AgentRegistryCoreService.delete(...args);
    }

    /** R1 新建空白 Agent（身份/去重/默认模板核心给出）。（契约类型经索引透传。） */
    createBlank(...args: Parameters<AgentRegistryService['createBlank']>): ReturnType<AgentRegistryService['createBlank']> {
        return this.AgentRegistryCoreService.createBlank(...args);
    }

    /** R1 YAML 导出编排（另存框留在宿主）。（契约类型经索引透传。） */
    exportYaml(...args: Parameters<AgentRegistryService['exportYaml']>): ReturnType<AgentRegistryService['exportYaml']> {
        return this.AgentRegistryCoreService.exportYaml(...args);
    }

    /** R1 YAML 导入编排（decode → 写入门禁校验 → upsert 落盘）。（契约类型经索引透传。） */
    importYaml(...args: Parameters<AgentRegistryService['importYaml']>): ReturnType<AgentRegistryService['importYaml']> {
        return this.AgentRegistryCoreService.importYaml(...args);
    }

    /** R1 选择器行编排（subagent 不进选择器，坏文件 label 回退文件名）。（契约类型经索引透传。） */
    pickerRows(...args: Parameters<AgentRegistryService['pickerRows']>): ReturnType<AgentRegistryService['pickerRows']> {
        return this.AgentRegistryCoreService.pickerRows(...args);
    }

    /** 存储配置有效性判定（双形态甄别；同步）。（契约类型经索引透传。） */
    assessStoredConfig(...args: Parameters<AgentRegistryService['assessStoredConfig']>): ReturnType<AgentRegistryService['assessStoredConfig']> {
        return this.AgentRegistryCoreService.assessStoredConfig(...args);
    }

    /** 失效面板与列表文案 descriptor 原样包（同步）。（契约类型经索引透传。） */
    storedConfigLabels(...args: Parameters<AgentRegistryService['storedConfigLabels']>): ReturnType<AgentRegistryService['storedConfigLabels']> {
        return this.AgentRegistryCoreService.storedConfigLabels(...args);
    }

    /** 默认模板（同步返回，不落盘）。（契约类型经索引透传。） */
    defaultDefinition(...args: Parameters<AgentRegistryService['defaultDefinition']>): ReturnType<AgentRegistryService['defaultDefinition']> {
        return this.AgentRegistryCoreService.defaultDefinition(...args);
    }

    /** 布局校验（表单保存路径与 decode 规则一致）。（契约类型经索引透传。） */
    validatePromptLayout(...args: Parameters<AgentRegistryService['validatePromptLayout']>): ReturnType<AgentRegistryService['validatePromptLayout']> {
        return this.AgentRegistryCoreService.validatePromptLayout(...args);
    }

    /** R16 会话 agent 元信息解析（AGENT_RUN_RESOLVE_KEYS 归一判定进核心）。（契约类型经索引透传。） */
    resolveSessionAgentMeta(...args: Parameters<AgentRegistryService['resolveSessionAgentMeta']>): ReturnType<AgentRegistryService['resolveSessionAgentMeta']> {
        return this.AgentRegistryCoreService.resolveSessionAgentMeta(...args);
    }
}
