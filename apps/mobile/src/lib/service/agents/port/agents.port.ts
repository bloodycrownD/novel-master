/**
 * 智能体域服务端口：registry / state / providers / providerModels 经手机端窄句柄露出
 * （成员 = 界面与 hooks 实际调用过的核心方法并集，界面拿不到核心服务对象）；其余成员
 * 是带手机侧编排的闭包。存储配置有效性五件（storedConfigHealth / buildDefaultAgentDefinition /
 * storedConfigInvalidReason / 两张文案表）是核心包 agentStoredConfigService 的同名转调面，
 * 界面经注册表取用、不直接引该服务单例。实现住 `impl/agents.service.ts`。
 */
import type {AgentDefinition} from '@novel-master/core/model/agent';
import type {AgentRegistryService, AgentStoredConfigService, StoredConfigHealth, StoredConfigInvalidCode} from '@novel-master/core/service/agent';
import type {PersistentState} from '@novel-master/core/service/persistent-state';
import type {AppError, Result} from '@novel-master/core/common';
import type {ProviderListItem, ProviderModelService, ProviderService} from '@novel-master/core/service/provider';
import type {SavedModel} from '@novel-master/core/model/provider';
import type {SessionService} from '@novel-master/core/service/chat';
import type {AgentMode} from '@/lib/model/agents/agent-editor-form';

export interface AgentsServiceDeps {
    readonly registry: AgentRegistryService;
    readonly state: PersistentState;
    readonly sessions: SessionService;
    readonly providers: ProviderService;
    readonly providerModels: ProviderModelService;
}

// 窄句柄类型只在本文件与 impl 体内标注引用（消费方一律经 AgentsService / ServiceSet 取形状），不进页面 import 面。
export interface AgentRegistryHandle {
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
export interface AgentStateHandle {
    getCurrentModelId(): Promise<Result<string | undefined, AppError>>;
}

/** 服务商清单的手机端窄句柄：编辑器表单装载服务商下拉用的读口。 */
export interface AgentProvidersHandle {
    list(): Promise<Result<ProviderListItem[], AppError>>;
}

/** 可选模型清单的手机端窄句柄：编辑器表单装载「专属模型」下拉用的读口。 */
export interface AgentProviderModelsHandle {
    selectableList(providerId: string): Promise<Result<SavedModel[], AppError>>;
}

export interface AgentPickerRow {
    readonly agentId: string;
    readonly label: string;
}

export type AgentPickerRows = {
    rows: AgentPickerRow[];
    currentId: string | undefined;
};

export interface AgentsService {
    readonly registry: AgentRegistryHandle;
    readonly state: AgentStateHandle;
    readonly providers: AgentProvidersHandle;
    readonly providerModels: AgentProviderModelsHandle;
    /** 内置工具名单探针：agentRulesService 同序装配内置表 + list（返回值不变）。 */
    builtinToolNames(): string[];
    /** wire 健康判定：核心包 agentStoredConfigService 同名方法的原样转调（无状态）。 */
    storedConfigHealth(raw: unknown): StoredConfigHealth<AgentDefinition>;
    /** 默认定义构建：与「新建空白 Agent」同款 prompts / runtime，保留显示名（核心包同名方法转调）。 */
    buildDefaultAgentDefinition(name: string): AgentDefinition;
    /** 失效原因 → 用户可读说明 descriptor（核心包同名方法原样转调，签名直取服务类型）。 */
    storedConfigInvalidReason: AgentStoredConfigService['storedConfigInvalidReason'];
    /** 存储配置失效面板与操作按钮文案表（核心包同一引用）。 */
    readonly storedConfigLabels: AgentStoredConfigService['storedConfigLabels'];
    /** Agent 列表文案表（核心包同一引用）。 */
    readonly agentListLabels: AgentStoredConfigService['agentListLabels'];
    /** 创建空白智能体；`mode` 传入时作为新定义的默认作用域直接落库，不传则维持既有行为（缺省 all，双侧可见）。 */
    createBlank(mode?: AgentMode, id?: string): Promise<Result<string, AppError>>;
    readonly picker: {
        loadRows(): Promise<Result<AgentPickerRows, AppError>>;
        loadSessionRows(sessionId: string): Promise<Result<AgentPickerRows, AppError>>;
        selectWorkspace(agentId: string): Promise<void>;
        selectSession(sessionId: string, agentId: string): Promise<void>;
        isRowSelected(agentId: string, index: number, currentId: string | undefined): boolean;
    };
    /** Display name for current agent; falls back to id or em dash when unset. */
    currentDisplayLabel(): Promise<string>;
    /** 失败沿 `Result.err` 接力（错误通道迁移四期），调用方弹窗 formatError 收口。 */
    exportYaml(agentId: string): Promise<Result<'saved' | 'cancelled', Error>>;
    /** 校验失败套「YAML 无效」前缀沿 Result 接力；decode/upsert 的平台异常归一后同走 Result.err。 */
    importYaml(agentId: string): Promise<Result<void, Error>>;
}
