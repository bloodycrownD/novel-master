/**
 * 智能体域服务端口：registry / state / providers / providerModels 经手机端窄句柄露出
 * （成员 = 界面与 hooks 实际调用过的核心方法并集，界面拿不到核心服务对象）；其余成员
 * 是带手机侧编排的闭包。存储配置有效性五件与内置工具名单探针已收回核心（§一表 2-5），
 * 判定与文案 descriptor 经 assessStoredConfig / storedConfigLabels 服务成员出（两端自译，
 * 红线 R8）；布局校验经 validatePromptLayout（§一表 18）。实现住 `impl/agents.service.ts`。
 */
import type {AgentDefinition} from '@novel-master/core/model/agent';
import type {AgentRegistryService} from '@novel-master/core/service/agent';
import type {PersistentState} from '@novel-master/core/service/persistent-state';
import type {AppError, Result} from '@novel-master/core/common';
import type {ProviderListItem, ProviderModelService, ProviderService} from '@novel-master/core/service/provider';
import type {SavedModel} from '@novel-master/core/model/provider';
import type {SessionService} from '@novel-master/core/service/chat';
import type {AgentMode} from '@/lib/model/agents/agent-editor-form';
import type {YamlDocumentManager} from '@/lib/manager/yaml-document.manager';

/** 工厂依赖：成员名 = 登记表条目名（spec service-composition §2.2 / §3.2 agents 行），YAML 导入导出经共享 manager 注入。 */
export interface AgentsServiceDeps {
    /** agentsRepo 仓储行：core AgentRegistryService 直通（§一表 6，行体 pick runtime 条目）。 */
    readonly agentsRepo: AgentRegistryService;
    readonly state: PersistentState;
    readonly sessions: SessionService;
    readonly coreProviders: ProviderService;
    readonly providerModels: ProviderModelService;
    readonly yamlDocumentManager: YamlDocumentManager;
    /**
   * 当前智能体 id 解析口（core `AgentRunShared.resolveCurrentId`：state 指针优先、
   * 回落 registry 首位——R16 外的另一条流）。核心单例不进 impl import 面（G-C/A3：
   * service impl 禁 core/service 值引），由登记行装配注入（spec §3.2 通道定义：
   * deps 注入合法）。
   */
    readonly resolveCurrentId: (projectId?: string) => Promise<Result<string | undefined, AppError>>;
}

// 窄句柄类型只在本文件与 impl 体内标注引用（消费方一律经 AgentsService / ServiceSet 取形状），不进页面 import 面。
export interface AgentRegistryHandle {
    /** 合并两层后的身份列表（仅 valid 文件；`general` 固定首位）。 */
    listAgentIds(projectId?: string): Promise<readonly string[]>;
    /** 按身份解析定义：项目层优先，未命中或 invalid 回落全局层；projectId 缺省只解析全局层。 */
    get(projectId: string | undefined, agentId: string): Promise<Result<AgentDefinition, AppError>>;
    /** 全局层 YAML wire（解析不校验 schema，供管理页健康检查）；缺失 → null。 */
    getRawWire(agentId: string): Promise<unknown | null>;
    /** 全局层写入；schema / 校验 / 同层展示名撞名等域校验失败收 `Result.err`（内置工具名单探针已内化核心，不再收 options）。 */
    upsert(agentId: string, def: AgentDefinition): Promise<Result<void, AppError>>;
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
    /** 创建空白智能体（身份与默认模板由核心编排给出）；`mode` 传入时作为新定义的默认作用域直接落库，不传则维持既有行为（缺省 all，双侧可见）。 */
    createBlank(mode?: AgentMode): Promise<Result<string, AppError>>;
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
    /** §一表 2 存储配置有效性判定（双形态甄别；核心同步成员一行转调）。 */
    readonly assessStoredConfig: AgentRegistryService['assessStoredConfig'];
    /** §一表 4 失效面板与列表文案 descriptor 原样包（两端自译；红线 R8 descriptor 保留）。 */
    readonly storedConfigLabels: AgentRegistryService['storedConfigLabels'];
    /** §一表 3 默认模板（同步返回，不落盘；preservedName 保留原显示名）。 */
    readonly defaultDefinition: AgentRegistryService['defaultDefinition'];
    /** §一表 18 表单布局校验（签名以核心零件成员为准；表单保存路径与 decode 规则一致）。 */
    readonly validatePromptLayout: AgentRegistryService['validatePromptLayout'];
}
