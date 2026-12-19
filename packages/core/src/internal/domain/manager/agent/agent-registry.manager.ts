/**
 * Agent 注册表管理器（裁定五下沉：实现宿主；应用侧类型仍是 api/service/agent/port 的
 * {@link AgentRegistryService}，本类结构满足该端口，装配链直接产出管理器实例）。
 *
 * 两层合并与 general 规则的单一归属：清单 =
 * 全局 ∪ 项目层文件，项目层条目按展示名覆盖全局层（判据 = 文件内 name
 * 展示名相同，同技能域覆盖同构）；`general` 固定排在 listAgentIds 首位
 * （空值回落目标）；registry.delete 只拒删 valid 的 general（invalid 可删，
 * 启动重种兜回）。三处虚拟 general 分支（list 合并 / upsert 拒同名 /
 * delete raw wire 拒删）随文件化拆除——general 是真实文件，不再有虚拟形态。
 *
 * R1 编排成员（createBlank / exportYaml / importYaml / pickerRows）与 R16
 * resolveSessionAgentMeta、validatePromptLayout / assessStoredConfig /
 * storedConfigLabels / defaultDefinition 随服务分层整改落进本管理器：
 * 两端各写的编排合并为核心一份，YAML 编解码、布局校验、显示名分配全部
 * 转 internal 零件（管理器→零件向下合法）。
 *
 * @module domain/manager/agent/agent-registry
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { AgentYamlCodec } from "@/internal/domain/component/agent/agent-yaml-codec.js";
import { BuiltinTools } from "@/internal/domain/manager/tool/register-builtin-tools.manager.js";
import { AgentDefinitionValidator } from "@/internal/domain/component/agent/agent-definition-validator.js";
import type { ValidateAgentDefinitionOptions } from "@/internal/domain/component/agent/agent-definition-validator.js";
import { AgentPromptLayoutValidator } from "@/internal/domain/component/agent/agent-prompt-layout.validator.js";
import type { PromptLayoutError } from "@/internal/domain/component/agent/agent-prompt-layout.validator.js";
import { AgentDefinitionWire } from "@/internal/domain/component/agent/stored-config-validity/agent-definition-wire-validator.js";
import { DefaultAgentDefinition } from "@/internal/domain/component/agent/stored-config-validity/default-agent-definition-builder.js";
import type { CoreMessageDescriptor } from "@/api/common/i18n/keys.js";
import type { StoredConfigInvalidCode } from "@/internal/domain/model/agent/stored-config-health.js";
import { AGENT_RUN_RESOLVE_KEYS } from "@/internal/domain/manager/agent/agent-run-shared.manager.js";
import { createTranslator, type MessageLike } from "@/api/common/i18n/index.js";
import { CORE_CATALOGS } from "@/api/common/i18n/generated-catalog.js";
import { SavedModelDisplayName } from "@/api/model/provider/format-saved-model-display-name.js";
import type { AgentDefinition, AgentDefinitionPatch, AgentMode } from "@/api/model/agent/agent-definition.js";
import type { AgentPickerRow } from "@/api/model/agent/picker-rows.js";
import type { SessionAgentMeta } from "@/api/model/agent/session-agent-meta.js";
import type { StoredConfigAssessment } from "@/api/model/agent/stored-config-assessment.js";
import type { StoredConfigLabelDescriptors } from "@/api/model/agent/stored-config-labels.js";
import type { AgentPromptLayout } from "@/api/model/prompt/agent-prompt-layout.js";
import type { SavedModel } from "@/api/model/provider/saved-model.js";
import type { LlmProvider } from "@/api/model/provider/provider.js";
import { Json } from "@/api/common/util/json.js";
import type { AgentDefinitionEntry, AgentDefinitionLayer } from "@/internal/domain/repository/agent/port/agent-definition.port.js";
import { GENERAL_AGENT_ID } from "@/api/model/agent/general-agent.js";
import { SqliteSavedModelRepository } from "@/internal/domain/repository/provider/impl/sqlite-saved-model.repository.js";
import { SqliteProviderRepository } from "@/internal/domain/repository/provider/impl/sqlite-provider.repository.js";

// 清单条目类型经 agentRegistry 行宿主转出（服务层不碰存储守卫：api/service 不直取 repo 面；声明处仍是 repo port，语义源不变）。
export type { AgentDefinitionEntry };

/** core 文案 translator：与两端 coreT 同参（CORE_CATALOGS + 固定 zh-CN，本轮两端一致）。 */
const coreT = createTranslator(CORE_CATALOGS, "zh-CN") as (message: MessageLike) => string;

/**
 * R16 模型标签三态读口切片（saved-model / provider 仓储直读；
 * getProvider 含悬空 providerId 的 PROVIDER_NOT_FOUND 归一，与 ProviderManager.get 同款）。
 */
interface AgentRegistryModelInfo {
    getSavedById(savedModelId: string): Promise<Result<SavedModel | null, AppError>>;
    getProvider(id: string): Promise<Result<LlmProvider, AppError>>;
}

/** 删除 agent 时读写当前 Agent 指针的窄切片（persistent-state 行；结构满足 PersistentStateService）。 */
interface AgentRegistryPersistentState {
    getCurrentAgentId(): Promise<Result<string | undefined, AppError>>;
    resetCurrentAgentId(): Promise<Result<void, AppError>>;
}

/**
 * Agent 注册表管理器（登记表 `agentRegistry` 行体）：依赖构造参数改取值属性
 * （对象装配拍板②）——repository 链（agent 定义文件经 revision-aware VFS）与
 * state / sessions / modelInfo 切片都在用的时候才取；仓储与管理器均无内存状态，
 * 每次现取与原行体装配一致。
 */
export class AgentRegistryManager {
    private get repos() { return CoreContainer.get("repositoryManager"); }

    /** agent 定义仓储链（全局/项目两层文件都经 revision-aware VFS 读写，source: "user"）——原 repository() 每次现造收进内部行 fileAgentDefinitionRepository（拍板⑨「管理器不碰连接」：repo 树类不许在管理器里现造）；函数行（同 vfs 口径），每次调用现造与原语义一致。 */
    private get fileAgentDefinitionRepository() { return CoreContainer.get("fileAgentDefinitionRepository"); }

    /** 注入时，删除当前 Agent 会清空工作区指针（state 行恒有值）。 */
    private get state(): AgentRegistryPersistentState { return CoreContainer.get("persistentStateService"); }

    /** 内置工具名单（写入门禁 policy 校验的 registeredToolNames 入参；名单与顺序同注册表）。 */
    private builtinToolNames(): Set<string> { return new Set(BuiltinTools.names()); }

    /** R16 模型标签三态读口（saved-model / provider 仓储直读；与 ProviderManager.get 同款归一）——每次现造切片对象，照旧在方法里 new。 */
    private modelInfo(): AgentRegistryModelInfo {
        return {
            // 与 ProviderModelService.getSavedById 同款：saved-model 仓储直读。
            getSavedById: (savedModelId) => this.repos.get(SqliteSavedModelRepository).queryById({ id: savedModelId }),
            // 与 ProviderManager.get 同款：repo 直读 + 悬空 providerId 归一
            // PROVIDER_NOT_FOUND（get 链路不触密钥库，secretStore 无需注入）。
            getProvider: async (id) => {
                const found = await this.repos.get(SqliteProviderRepository).queryById(id);
                if (!found.ok) { return Result.err(found.error); }
                if (found.value == null) {
                    return Result.err(new AppError("PROVIDER_NOT_FOUND", { detail: `Provider not found: ${id}`, providerId: id }));
                }
                return Result.ok(found.value);
            },
        };
    }

    async listAgentIds(projectId?: string): Promise<Result<readonly string[], AppError>> {
        const listed = await this.list(projectId);
        if (!listed.ok) {
            return Result.err(listed.error);
        }
        const ids: string[] = [];
        let hasGeneral = false;
        for (const entry of listed.value) {
            if (entry.kind !== "valid") { continue; }
            // invalid 的 general 不进候选（空值回落跳过它退到下一个真实 agent）。
            if (entry.fileName === GENERAL_AGENT_ID) { hasGeneral = true; }
            ids.push(entry.fileName);
        }
        // general 固定首位（空值回落目标；缺失时首轮即被启动重种补回）。
        return Result.ok(hasGeneral ? [GENERAL_AGENT_ID, ...ids.filter((id) => id !== GENERAL_AGENT_ID)] : ids);
    }

    async list(projectId?: string): Promise<Result<readonly AgentDefinitionEntry[], AppError>> {
        const [globalResult, projectResult] = await Promise.all([
            this.fileAgentDefinitionRepository().listEntries("global"),
            this.fileAgentDefinitionRepository().listEntries("project", projectId),
        ]);
        if (!globalResult.ok) {
            return Result.err(globalResult.error);
        }
        if (!projectResult.ok) {
            return Result.err(projectResult.error);
        }
        const globalEntries = globalResult.value;
        const projectEntries = projectResult.value;
        // 项目层按展示名覆盖全局层：被覆盖的全局条目不进清单（不参与展示名
        // 匹配与 task 候选，T-AG1）。invalid 条目无可靠展示名，不参与覆盖、原样保留。
        const projectNames = new Set(projectEntries.filter((e) => e.kind === "valid").map((e) => e.def.name.trim()));
        const merged = [
            ...globalEntries.filter((e) => !(e.kind === "valid" && projectNames.has(e.def.name.trim()))),
            ...projectEntries,
        ];
        // valid general 提到首位（管理页/候选的稳定次序），其余按文件名排序。
        const isGeneral = (e: AgentDefinitionEntry): boolean => e.kind === "valid" && e.fileName === GENERAL_AGENT_ID;
        return Result.ok([...merged.filter(isGeneral), ...merged.filter((e) => !isGeneral(e)).sort((a, b) => {
            if (a.fileName !== b.fileName) { return a.fileName < b.fileName ? -1 : 1; }
            if (a.layer !== b.layer) { return a.layer === "global" ? -1 : 1; }
            return 0;
        })]);
    }

    async getRawWire(agentId: string): Promise<Result<unknown | null, AppError>> {
        return this.fileAgentDefinitionRepository().getRawWireAt("global", undefined, agentId);
    }

    async get(projectId: string | undefined, agentId: string): Promise<Result<AgentDefinition, AppError>> {
        // 项目层优先，未命中或 invalid 回落全局层（两层解析恢复，resolve-agent-for-project 消费）。
        const projectDef = await this.fileAgentDefinitionRepository().getValid("project", projectId, agentId);
        if (!projectDef.ok) {
            return Result.err(projectDef.error);
        }
        let def = projectDef.value;
        if (def == null) {
            const globalDef = await this.fileAgentDefinitionRepository().getValid("global", undefined, agentId);
            if (!globalDef.ok) {
                return Result.err(globalDef.error);
            }
            def = globalDef.value;
        }
        return def != null ? Result.ok(def) : Result.err(new AppError("AGENT_NOT_FOUND", {detail: `agent not found: ${agentId}`, agentId}));
    }

    async upsert(agentId: string, def: AgentDefinition, options: ValidateAgentDefinitionOptions = {}): Promise<Result<void, AppError>> {
        // prompts 缺省补空布局（create 前形状归一化）：除 name 外所有字段均有默认值，
        // prompts 一族（含 persist / dynamic 数组）缺省时补 `[]`，让 `{name}` 成为最小
        // 合法 create（与内置 general 的空 persist/dynamic 同构）。仅 undefined（真缺省）
        // 补空布局；null 与非对象形状（字符串 / 数字 / 数组）都是显式脏输入，原样透传
        // 给校验层拒绝——禁止静默洗白后落盘空布局。
        const prompts = def.prompts as AgentPromptLayout | undefined;
        let defaulted = def;
        if (prompts === undefined) {
            defaulted = { ...def, prompts: { persist: [], dynamic: [] } };
        } else if (prompts != null && typeof prompts === "object" && !Array.isArray(prompts)) {
            const persist = prompts.persist as AgentPromptLayout["persist"] | undefined;
            const dynamic = prompts.dynamic as AgentPromptLayout["dynamic"] | undefined;
            if (persist == null || dynamic == null) {
                defaulted = { ...def, prompts: { ...prompts, ...(persist == null ? { persist: [] } : {}), ...(dynamic == null ? { dynamic: [] } : {}) } };
            }
        }
        const validation = await AgentDefinitionValidator.validate(defaulted, this.builtinToolNames(), options);
        if (!validation.ok) { return validation; }
        const trimmedName = defaulted.name.trim();
        if (trimmedName.length === 0) {
            return Result.err(new AppError("AGENT_INVALID_SCHEMA", {detail: "agent name must not be empty"}));
        }
        // 撞名校验（同层口径）：全局层内其他 valid 文件同展示名即拒；项目层
        // 文件经文件工具直写、可绕过本门，运行时歧义由 task 查找兜底（§3.4）。
        const globalEntries = await this.fileAgentDefinitionRepository().listEntries("global");
        if (!globalEntries.ok) {
            return Result.err(globalEntries.error);
        }
        for (const entry of globalEntries.value) {
            if (entry.kind !== "valid" || entry.fileName === agentId) { continue; }
            if (entry.def.name.trim() === trimmedName) {
                return Result.err(new AppError("AGENT_DUPLICATE_NAME", {descriptor: {key: "error.agent.duplicate_name"}}));
            }
        }
        const yaml = AgentYamlCodec.encode({...defaulted, name: trimmedName});
        if (!yaml.ok) { return Result.err(yaml.error); }
        const saved = await this.fileAgentDefinitionRepository().writeGlobal(agentId, yaml.value);
        if (!saved.ok) { return Result.err(saved.error); }
        return Result.ok(undefined);
    }

    async update(agentId: string, patch: AgentDefinitionPatch, options: ValidateAgentDefinitionOptions = {}): Promise<Result<AgentDefinition, AppError>> {
        const currentResult = await this.fileAgentDefinitionRepository().getValid("global", undefined, agentId);
        if (!currentResult.ok) {
            return Result.err(currentResult.error);
        }
        const current = currentResult.value;
        if (current == null) {
            return Result.err(new AppError("AGENT_NOT_FOUND", {detail: `agent not found: ${agentId}`, agentId}));
        }
        const merged = Json.mergePatch(current, patch);
        const saved = await this.upsert(agentId, merged, options);
        if (!saved.ok) { return Result.err(saved.error); }
        return Result.ok(merged);
    }

    async delete(agentId: string, projectId?: string): Promise<Result<void, AppError>> {
        const layer: AgentDefinitionLayer = projectId != null ? "project" : "global";
        const exists = await this.fileAgentDefinitionRepository().existsAt(layer, projectId, agentId);
        if (!exists.ok) {
            return Result.err(exists.error);
        }
        if (!exists.value) {
            return Result.err(new AppError("AGENT_NOT_FOUND", {detail: `agent not found: ${agentId}`, agentId}));
        }
        // 不可删门精确口径：valid 的 general 拒删（回落基线）；坏文件可删
        // （管理页修复路径），fs rm 直删不经过本门——三者都由启动重种兜回。
        const validResult = await this.fileAgentDefinitionRepository().getValid(layer, projectId, agentId);
        if (!validResult.ok) {
            return Result.err(validResult.error);
        }
        const valid = validResult.value;
        if (agentId === GENERAL_AGENT_ID && valid != null) {
            return Result.err(new AppError("AGENT_INVALID_SCHEMA", {descriptor: {key: "error.agent.invalid_schema.builtin_not_deletable", params: {name: GENERAL_AGENT_ID}}}));
        }
        const removed = await this.fileAgentDefinitionRepository().deleteAt(layer, projectId, agentId);
        if (!removed.ok) { return Result.err(removed.error); }
        if (this.state) {
            const current = await this.state.getCurrentAgentId();
            if (current.ok && current.value === agentId) {
                const reset = await this.state.resetCurrentAgentId();
                if (!reset.ok) {
                    return Result.err(reset.error);
                }
            }
        }
        return Result.ok(undefined);
    }

    /**
   * R1 新建空白 Agent（desktop `agent-registry.createBlank` 与 mobile
   * `agents.service.createBlank` 的合并编排）：`agent-${Date.now()}` 身份 +
   * 起名去重（valid 取展示名、invalid 回退文件名）+ 默认模板（DefaultAgentDefinition，
   * maxSteps 20 + 空 persist/dynamic，红线 R9）+ `mode` 传入时落库。
   */
    async createBlank(params: { mode?: AgentMode } = {}): Promise<Result<{ agentId: string; definition: AgentDefinition }, AppError>> {
        const agentId = `agent-${Date.now()}`;
        // 起名查重吃文件化清单的展示名（valid 取 def.name；invalid 无可靠展示名
        // 回退文件名）。listAgentIds 只有身份 id，取不到展示名会让 agent1 撞现存
        // 重名被 AGENT_DUPLICATE_NAME 拒。取 `agentN` 首个未占用名：trim 后精确
        // 匹配，空名不占号。
        const listed = await this.list(undefined);
        if (!listed.ok) {
            return Result.err(listed.error);
        }
        const slots = listed.value.map((entry) => ({
            id: entry.fileName,
            name: entry.kind === "valid" ? entry.def.name : entry.fileName,
        }));
        const used = new Set<string>();
        for (const slot of slots) {
            const trimmed = slot.name.trim();
            if (trimmed.length > 0) {
                used.add(trimmed);
            }
        }
        let n = 1;
        while (used.has(`agent${n}`)) {
            n += 1;
        }
        const name = `agent${n}`;
        const definition: AgentDefinition = {
            ...DefaultAgentDefinition.build(name),
            // 可选作用域随 tab 落库；请求体缺省 / undefined 时容忍（= 现行为不设 mode）。
            ...(params.mode != null ? { mode: params.mode } : {}),
        };
        const saved = await this.upsert(agentId, definition);
        if (!saved.ok) { return Result.err(saved.error); }
        return Result.ok({ agentId, definition });
    }

    /**
   * R1 YAML 导出编排：取全局层定义 → 编码 → 文件名 `${agentId}.agent.yaml`。
   * 另存框等平台编排留在宿主 handler；错误文案映射两端各自保留（红线 R8）。
   */
    async exportYaml(agentId: string): Promise<Result<{ yaml: string; fileName: string }, AppError>> {
        const def = await this.get(undefined, agentId);
        if (!def.ok) { return Result.err(def.error); }
        const encoded = AgentYamlCodec.encode(def.value);
        if (!encoded.ok) { return Result.err(encoded.error); }
        return Result.ok({ yaml: encoded.value, fileName: `${agentId}.agent.yaml` });
    }

    /**
   * R1 YAML 导入编排：decode（布局校验随 codec）→ 写入门禁校验 → upsert 落盘。
   * 「Agent YAML 无效」前缀 / descriptor 文案映射留在两端 handler（红线 R8）。
   */
    async importYaml(params: { agentId?: string; yaml: string }): Promise<Result<AgentDefinition, AppError>> {
        const decoded = AgentYamlCodec.decode(params.yaml);
        if (!decoded.ok) { return Result.err(decoded.error); }
        const def = decoded.value;
        const validation = await AgentDefinitionValidator.validate(def, this.builtinToolNames());
        if (!validation.ok) { return Result.err(validation.error); }
        const saved = await this.upsert(params.agentId ?? "", def);
        if (!saved.ok) { return Result.err(saved.error); }
        return Result.ok(def);
    }

    /**
   * R1 选择器行编排（desktop `agent.ts listPicker` 行循环与 mobile
   * `agents.service.loadAgentRows` 同构合并）：subagent 不进选择器，
   * 坏文件 label 回退文件名。`currentId`（workspace / session 指针）由宿主拼装。
   */
    async pickerRows(): Promise<Result<readonly AgentPickerRow[], AppError>> {
        const idsResult = await this.listAgentIds(undefined);
        if (!idsResult.ok) {
            return Result.err(idsResult.error);
        }
        const rows: AgentPickerRow[] = [];
        for (const agentId of idsResult.value) {
            let label = agentId;
            const def = await this.get(undefined, agentId);
            if (def.ok) {
                if (def.value.mode === "subagent") { continue; }
                label = def.value.name?.trim() || agentId;
            }
            rows.push({ agentId, label });
        }
        return Result.ok(rows);
    }

    /** §一表 2 存储配置有效性判定（双形态甄别：领域对象直收，wire 走 assess）。 */
    // nm-style: keep-public — 跨层唯一入口：AgentDefinitionWire 住 core internal，生产调用方在 desktop IPC 与 mobile agents 仓储经 runtime 接缝消费，薄门面保留。
    assessStoredConfig(definition: unknown): StoredConfigAssessment {
        return AgentDefinitionWire.resolveFromStorage(definition);
    }

    /** §一表 4 失效面板与列表文案 descriptor 原样包（两端自译）。 */
    storedConfigLabels(): StoredConfigLabelDescriptors {
        return {
            invalidReason: (code) => StoredConfigLabels.invalidReason(code),
            ...STORED_CONFIG_LABELS,
            ...AGENT_LIST_LABELS,
        };
    }

    /** §一表 3 默认模板（不落盘；createBlank 内部同源）。 */
    defaultDefinition(preservedName = ""): AgentDefinition {
        return DefaultAgentDefinition.build(preservedName);
    }

    /** §一表 18 布局校验（表单保存路径与 decode 规则一致；两端经服务行消费）。 */
    // nm-style: keep-public — 跨层唯一入口：AgentPromptLayoutValidator 住 core internal，生产调用方在 desktop IPC 与 mobile agents 仓储经 runtime 接缝消费，薄门面保留。
    validatePromptLayout(layout: AgentPromptLayout): Result<AgentPromptLayout, PromptLayoutError> {
        return AgentPromptLayoutValidator.validate(layout);
    }

    /**
   * R16 会话 agent 元信息解析（desktop `prompt.ts agentMeta` 与 mobile
   * `chat-agent-meta.load` 的同构链合并，desktop 链为底本、超集形状两头够用）：
   * resolveForProject → `AGENT_RUN_RESOLVE_KEYS` 归一 `source: "none"`（错误归一
   * 判定进核心，两端常量 import 删除）→ 会话配置模型兜底 → 模型标签三态
   * （存在 / 已关闭 / 不存在 + `modelDisabled` 旗标）→ modelSource 优先级链。
   */
    async resolveSessionAgentMeta(params: { projectId: string; sessionId: string }): Promise<Result<SessionAgentMeta, AppError>> {
        const resolved = await CoreContainer.get("agentProjectResolver").resolve(params.projectId, params.sessionId);
        // resolve 已知失败沿 Result 到达，就地归一（错误通道迁移七期）：resolve keys →
        // source:'none'（T-C2 口径不变），其余沿 Result 上行交宿主转码。
        if (!resolved.ok) {
            if (AppErrorOps.is(resolved.error) && AGENT_RUN_RESOLVE_KEYS.has(resolved.error.key)) {
                return Result.ok({
                    source: "none",
                    agentId: undefined,
                    agentName: coreT({key: "ui.session.agent_unconfigured"}),
                    modelLabel: "—",
                    hasDedicatedModel: false,
                    modelSource: "session",
                });
            }
            return Result.err(resolved.error);
        }
        const { definition, agentId } = resolved.value;
        // workspace 层已移除：模型解析链收窄为 agent pin → session.modelId。
        // 这里读 session 配置拿 modelId，同时用于 modelSource 判定。
        // R16 会话配置读取口：会话管理器每次现造（无内存状态，依赖自己的取值属性取行），与项目域 resolve 链共用同一语义源。
        const sessionConfig = await CoreContainer.get("sessionManager").getSessionAgentConfig(params.sessionId);
        if (!sessionConfig.ok) { return Result.err(sessionConfig.error); }
        const savedModelId = definition.model ?? sessionConfig.value.modelId;
        // 展示层结构化（模型开关 spec §5.3）：label 一律 Result.ok 三态——
        // 存在/已关闭（modelDisabled:true）/不存在（占位 label + modelDisabled:true）；报错只在执行落点。
        let modelLabel = coreT({key: "ui.chat.no_model_selected"});
        let modelDisabled: boolean | undefined;
        if (savedModelId) {
            const saved = await this.modelInfo().getSavedById(savedModelId);
            if (!saved.ok) { return Result.err(saved.error); }
            if (saved.value == null) {
                modelLabel = coreT({key: "ui.provider.model_missing"});
                modelDisabled = true;
            } else {
                const provider = await this.modelInfo().getProvider(saved.value.providerId);
                if (!provider.ok) { return Result.err(provider.error); }
                modelLabel = SavedModelDisplayName.format(provider.value.displayName, saved.value.modelName);
                modelDisabled = !saved.value.enabled;
            }
        }
        const hasDedicatedModel = definition.model != null && definition.model !== "";
        // modelSource 优先级链：agent pin 压制一切 → 否则取 session。
        const modelSource: "agent-pin" | "session" = hasDedicatedModel ? "agent-pin" : "session";
        // 项目智能体已下线：resolve 永远走 session 分支。
        return Result.ok({
            source: "session",
            agentId,
            agentName: definition.name,
            modelLabel,
            hasDedicatedModel,
            modelSource,
            ...(modelDisabled !== undefined ? { modelDisabled } : {}),
        });
    }
}

export const StoredConfigLabels = {
    /** 失效原因 → 用户可读说明。 */
    invalidReason(code: StoredConfigInvalidCode): CoreMessageDescriptor {
        switch (code) {
            case "outdated_version":
                return STORED_CONFIG_LABELS.reasonOutdatedVersion;
            case "removed_feature":
                return STORED_CONFIG_LABELS.reasonRemovedFeature;
            case "broken_wire":
                return STORED_CONFIG_LABELS.reasonBrokenWire;
        }
    },
} as const;

/** 存储配置失效面板与操作按钮文案（Mobile / Desktop 共用）。 */
export const STORED_CONFIG_LABELS = {
    invalidTitle: { key: "label.agent.invalid_title" },
    reasonOutdatedVersion: { key: "label.agent.reason_outdated_version" },
    reasonRemovedFeature: { key: "label.agent.reason_removed_feature" },
    reasonBrokenWire: { key: "label.agent.reason_broken_wire" },
    eventsRestoreAndSave: { key: "label.agent.action_restore_and_save" },
    eventsClearAndSave: { key: "label.agent.action_clear_and_save" },
    agentDelete: { key: "label.agent.action_delete" },
    agentOverwriteDefault: { key: "label.agent.action_overwrite_default" },
    agentBack: { key: "label.agent.action_back" },
} as const satisfies Record<string, CoreMessageDescriptor>;

/** Agent 列表文案（含失效标签；基础项自表单层 ui-labels 并入）。 */
export const AGENT_LIST_LABELS = {
    needsRepair: { key: "label.agent.needs_repair" },
    maxSteps: (n: number): CoreMessageDescriptor => ({ key: "label.agent.max_steps", params: { n } }),
    configInvalid: { key: "label.agent.config_invalid" },
} as const;
