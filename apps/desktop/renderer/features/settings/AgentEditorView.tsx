import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type KeyboardEvent as ReactKeyboardEvent,
    type ReactNode,
} from "react";
import { Agent, AgentDefault, AgentDtoCodec, type AgentDefinition } from "@shared/logic/agent";
import { coreT } from "@shared/logic/core-i18n";
import { Result } from "@shared/logic/errors";

import {
    DEFAULT_SKILLS_INDEX_PREFIX,
    type DynamicPromptBlock,
    type EditorPersistPromptBlock,
    type PersistTextPromptBlock,
} from "@shared/logic/prompt";
import {
    ROLE_OPTIONS,
    TOOL_MODE_OPTIONS,
    MODE_OPTIONS,
    PROMPT_REGION_LABELS,
    blockTypeLabel,
    buildAgentDefinitionFromForm,
    countEffectiveFormPromptSources,
    countFormPromptSources,
    createDefaultDynamicTextBlock,
    createDefaultPersistTextBlock,
    definitionToForm,
    deletePersistTextBlock,
    formSnapshotJson,
    hasAnyPromptRegionEnabled,
    mapPersistTextBlocks,
    movePersistTextBlock,
    AgentToolCatalog,
    BUILTIN_TOOL_CATALOG,
    withWorkplaceToggle,
    type AgentMode,
    type ToolsMode,
    type PromptLayoutValidation,
} from "@shared/config-forms/agent";
import { AgentWorkplaceBlockCard } from "./AgentWorkplaceBlockCard";
import { PromptCollapsibleField } from "./PromptCollapsibleField";
import { ToolPolicyPicker } from "./ToolPolicyPicker";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { showToast } from "@/components/ui/show-toast";
import { toastSettingsError } from "@/utils/settings-feedback";
import { toastSettingsSuccess } from "@/utils/settings-feedback";
import {
    ipcAgentRegistryDelete,
    ipcAgentRegistryGet,
    ipcAgentRegistryInsert,
    ipcAgentRegistryUpdate,
    ipcAgentRegistryDefaultDefinition,
    ipcAgentRegistryStoredConfigLabels,
    ipcAgentRegistryValidatePromptLayout,
    ipcAgentYamlExport,
    ipcAgentYamlImport,
    ipcModelsList,
    ipcProvidersList,
} from "@/ipc/client";
import { primeStoredConfigLabels } from "@shared/logic/stored-config-validity";
import { storedConfigLabelsI18n } from "@shared/logic/stored-config-validity";
import type { AgentLocationDto, AgentPromptLayout } from "@shared/ipc-types";
import type { SettingsNavHandle } from "./settings-nav";
import {
    SettingsField,
    SettingsFormSection,
    SettingsPanel,
    SettingsSection,
} from "./settings-ui";
import { Switch } from "@/components/ui/Switch";
import { handleMultilineSubmitKeyDown } from "@/utils/textarea-enter-shortcuts";
import { PromptMacroTextarea } from "./PromptMacroTextarea";
import { PROMPT_INSERTABLE_MACROS } from "./prompt-macro-input";
import { insertTextAtSelection } from "./prompt-macro-input";
import type { RefObject } from "react";

/** 非当前编辑块共用的空 ref（芯片插入只针对聚焦块）。 */
const inactiveDynamicTextareaRef: RefObject<HTMLTextAreaElement | null> = {
    current: null,
};

/**
 * 「原绑定模型当前不可用」置顶项的 option value。
 * 用哨兵串而非真实 modelId：它只在列表加载不全时出现，不与任何 savedModel 撞值。
 */
const UNRESOLVED_MODEL_OPTION_VALUE = "__unresolved_original_model__";

type Nav = SettingsNavHandle;

type ProviderOption = { id: string; label: string };
type ModelOption = {
    id: string;
    vendorModelId: string;
    displayName: string;
    providerId: string;
};
type TextareaKeyEvent = ReactKeyboardEvent<HTMLTextAreaElement>;

export function AgentEditorView({ nav }: { nav: Nav }) {
    const [editorInit] = useState(() => {
        const newAgent = nav.navState.newAgent;
        return {
            newAgent,
            agentId: newAgent != null ? `agent-${Date.now()}` : nav.navState.editingAgentId,
        };
    });
    const newAgentDraft = editorInit.newAgent;
    const agentId = editorInit.agentId;
    const creatingAgentRef = useRef(newAgentDraft != null);
    const [creatingAgent, setCreatingAgent] = useState(newAgentDraft != null);
    const [name, setName] = useState("");
    const [maxSteps, setMaxSteps] = useState("20");
    const [modelEnabled, setModelEnabled] = useState(false);
    const [providerId, setProviderId] = useState("");
    const [savedModelId, setModelId] = useState("");
    /**
   * def.model 有值、但当前模型列表里找不到它时的原串（服务商被删 / 列表加载失败）。
   * 非 null 时下拉停在置顶的「不可用」项，保存按「未被动过则保留原绑定」处理。
   */
    const [unresolvedId, setUnresolvedId] = useState<string | null>(null);
    /** 用户是否显式动过「专属模型」下拉（动过之后保存不再自动保留 unresolved 原值）。 */
    const [modelTouchedByUser, setModelTouchedByUser] = useState(false);
    const [systemEnabled, setSystemEnabled] = useState(false);
    const [systemContent, setSystemContent] = useState("");
    const [persistEnabled, setPersistEnabled] = useState(false);
    const [dynamicEnabled, setDynamicEnabled] = useState(false);
    const [workplaceEnabled, setWorkplaceEnabled] = useState(false);
    const [workplaceAssistantText, setWorkplaceAssistantText] = useState("");
    // 自定义附加信息开关 / 文本（对应域 prompts.customAttach）。
    const [customAttachEnabled, setCustomAttachEnabled] = useState(false);
    const [customAttachText, setCustomAttachText] = useState("");
    // 技能能力总开关（缺省开）：关 = 不注入技能索引且不注册 skill 工具。
    const [skillsEnabled, setSkillsEnabled] = useState(true);
    // 技能索引前缀语（索引段首行，缺省默认文案）。
    const [skillsPrefix, setSkillsPrefix] = useState(DEFAULT_SKILLS_INDEX_PREFIX);
    // 人类可读的 agent 描述（对应域 description，多行文本）。
    const [description, setDescription] = useState("");
    const [persist, setPersist] = useState<EditorPersistPromptBlock[]>([]);
    const [dynamic, setDynamic] = useState<DynamicPromptBlock[]>([]);
    const [toolsMode, setToolsMode] = useState<ToolsMode>("default");
    const [mode, setMode] = useState<AgentMode>("all");
    const [toolsSelected, setToolsSelected] = useState<string[]>([]);
    const [providers, setProviders] = useState<ProviderOption[]>([]);
    const [savedModels, setModels] = useState<ModelOption[]>([]);
    const [savedBaseline, setSavedBaseline] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [invalidReason, setInvalidReason] = useState<string | null>(null);
    const [loadedAgent, setLoadedAgent] = useState<Agent | null>(() => {
        if (newAgentDraft != null && agentId != null) {
            const definition: AgentDefinition = { ...AgentDefault.build(newAgentDraft.name), mode: newAgentDraft.mode };
            return new Agent(agentId, "global", null, null, "", Result.ok(definition));
        }
        return null;
    });
    const [saving, setSaving] = useState(false);
    const [confirmImport, setConfirmImport] = useState(false);
    const dynamicTextareaRef = useRef<HTMLTextAreaElement | null>(null);
    const [insertIndex, setInsertIndex] = useState<number | null>(null);

    const formInput = {
        name,
        maxSteps,
        mode,
        modelEnabled,
        providerId,
        savedModelId: savedModelId,
        toolsMode,
        toolsSelected,
        systemEnabled,
        systemContent,
        persistEnabled,
        dynamicEnabled,
        workplaceEnabled,
        workplaceAssistantText,
        customAttachEnabled,
        customAttachText,
        skillsEnabled,
        skillsPrefixText: skillsPrefix,
        description,
        persist,
        dynamic,
    };
    const snapDeps = [
        name,
        maxSteps,
        mode,
        modelEnabled,
        providerId,
        savedModelId,
        toolsMode,
        toolsSelected,
        systemEnabled,
        systemContent,
        persistEnabled,
        dynamicEnabled,
        workplaceEnabled,
        workplaceAssistantText,
        customAttachEnabled,
        customAttachText,
        skillsEnabled,
        skillsPrefix,
        description,
        persist,
        dynamic,
    ];
    const snapshot = useMemo(() => formSnapshotJson(formInput), snapDeps);

    /**
   * 扁平化：一次性加载全服务商 savedModels，供「专属模型」下拉直接选。
   * 替代旧的「服务商二级联动」UI——模型 label 已含服务商前缀，无需单独选服务商。
   *
   * ⚠️ 失败不吞：单个服务商失败时它的模型整体缺席，若照旧返回空数组，
   * 调用方会把「列表没加载出来」误判成「本来就没绑定专属模型」，
   * 用户随手改个名字点保存就把原绑定从库里删掉。失败信息随返回值上抛。
   */
    // nm-style: keep-local — 回调承载模型列表装载与失败上抛的状态机，内联回 useCallback 会让调用参数跨行
    const loadModels = async (providerRows: ProviderOption[]) => {
        const requests = providerRows.map(async (p) => {
            // 可选列表只含启用模型（模型开关 spec §5.4 desktop 4）；pin 了已关闭模型走既有 unresolved 机制。
            const res = await ipcModelsList({ providerId: p.id, enabledOnly: true });
            if (!res.ok) {
                return { providerId: p.id, models: [], failed: true as const };
            }
            return {
                providerId: p.id,
                failed: false as const,
                models: res.data.map((m) => ({
                    id: m.id,
                    vendorModelId: m.vendorModelId,
                    displayName: m.displayName?.trim() || m.vendorModelId,
                    providerId: p.id,
                })),
            };
        });
        const settled = await Promise.all(requests);
        const models = settled.flatMap((r) => r.models);
        const failedProviderIds = settled
            .filter((r) => r.failed)
            .map((r) => r.providerId);
        setModels(models);
        return { models, failedProviderIds };
    };
    const loadAllModels = useCallback(loadModels, []);

    /**
   * applyDefinition 的第二参（模型绑定形态）——刻意不加第三个位置参数：
   * - null：出厂/显式无绑定（def.model 缺省）。
   * - { providerId, modelId }：解析到具体模型。
   * - { unresolved: true, rawId }：def.model 有值但当前模型列表里找不到
   *   （服务商被删 / 列表加载失败）——按「保留原绑定」处理，不得当成无绑定。
   */
    type ModelPin =
        | null
        | { providerId: string; modelId: string }
        | { unresolved: true; rawId: string };

    /** 把 def 填入全部表单 state 并落 dirty 基线（普通加载与内置 general 共用）。 */
    // nm-style: keep-local — 回调承载表单回填与基线落位的状态机，内联回 useCallback 会让调用参数跨行
    const applyDef = (def: AgentDefinition, pinned: ModelPin) => {
        const promptForm = definitionToForm(def);
        setName(def.name ?? "");
        setMode(promptForm.mode);
        setMaxSteps(String(def.runtime?.maxSteps ?? 20));
        setSystemEnabled(promptForm.systemEnabled);
        setSystemContent(promptForm.systemContent);
        setPersistEnabled(promptForm.persistEnabled);
        setDynamicEnabled(promptForm.dynamicEnabled);
        setWorkplaceEnabled(promptForm.workplaceEnabled);
        setWorkplaceAssistantText(promptForm.workplaceAssistantText);
        // customAttach 从域 layout 反推开关，customAttachText 直读 prompts.customAttach
        // （definitionToForm 的返回类型沿用表单输入的可选声明，回填时按缺省兜底）。
        setCustomAttachEnabled(promptForm.customAttachEnabled ?? false);
        setCustomAttachText(promptForm.customAttachText ?? "");
        setSkillsEnabled(promptForm.skillsEnabled ?? true);
        const prefix = promptForm.skillsPrefixText;
        setSkillsPrefix(prefix ?? DEFAULT_SKILLS_INDEX_PREFIX);
        setDescription(promptForm.description ?? "");
        setPersist([...promptForm.persist]);
        setDynamic([...promptForm.dynamic]);

        const toolsWire = AgentToolCatalog.toolsSelectionFromDefinition(def);
        setToolsMode(toolsWire.mode);
        setToolsSelected([...toolsWire.selected]);

        // 无 model pin（含 general 出厂态）：下拉停在「默认(跟随)」，不预填具体模型。
        // unresolved（def.model 有值但列表里找不到）：保持「专属模型已开启」，
        // 下拉停在置顶的不可用项，保存时按未被动过则原样保留 def.model。
        let unresolvedRawId: string | null = null;
        if (pinned != null && "unresolved" in pinned) {
            unresolvedRawId = pinned.rawId;
        }
        const modelOn = pinned != null;
        setUnresolvedId(unresolvedRawId);
        setModelTouchedByUser(false);
        setModelEnabled(modelOn);
        let modelProviderId = "";
        if (pinned != null && "providerId" in pinned) {
            modelProviderId = pinned.providerId;
        }
        setProviderId(modelProviderId);
        let modelId = "";
        if (pinned != null && "modelId" in pinned) {
            modelId = pinned.modelId;
        }
        setModelId(modelId);

        const baseline = {
            name: def.name ?? "",
            maxSteps: String(def.runtime?.maxSteps ?? 20),
            modelEnabled: modelOn,
            providerId: modelProviderId,
            savedModelId: modelId,
            toolsMode: toolsWire.mode,
            toolsSelected: [...toolsWire.selected],
            ...promptForm,
            persist: [...promptForm.persist],
            // 基线侧必须显式带 mode（core2 §9 B 的三处联动之一）：
            // core 的 formSnapshotJson 已把 mode 无条件纳入输出，此处不传 ⇒
            // 基线 JSON 缺 mode 键、实时快照有 mode ⇒ 打开任意智能体即显示「未保存」。
            // 放在 ...promptForm 之后：promptForm.mode 的口径与本行一致，
            // 显式写出是为了让这条联动在本文件里看得见、不会被后续重构悄悄删掉。
            mode: def.mode ?? "all",
        };
        setSavedBaseline(formSnapshotJson(baseline));
    };
    const applyDefinition = useCallback(applyDef, []);

    // nm-style: keep-local — 回调承载整份 Agent 配置装载的状态机，内联回 useCallback 会让调用参数跨行
    const loadAgentImpl = async () => {
        if (!agentId) return;
        setLoading(true);
        setLoadError(null);
        setInvalidReason(null);
        try {
            if (creatingAgentRef.current) {
                const [providerRes, labelsRes] = await Promise.all([ipcProvidersList(), ipcAgentRegistryStoredConfigLabels()] as const);
                if (labelsRes.ok) {
                    primeStoredConfigLabels(labelsRes.data);
                }
                const providerRows = (providerRes.ok ? providerRes.data : []).map((p) => ({ id: p.id, label: p.displayName }));
                setProviders(providerRows);
                await loadAllModels(providerRows);
                if (newAgentDraft != null) {
                    applyDefinition({ ...AgentDefault.build(newAgentDraft.name), mode: newAgentDraft.mode }, null);
                }
                return;
            }
            setLoadedAgent(null);
            // general 已落真实文件（合并清单首位，变更点 37）：与本表单同一加载链，
            // 可编辑可保存（内容不设防是 core 侧声明，spec §3.4）。
            // 失效文案 descriptor 同批装载（§一表 4 局部异步化）：prime 先于失效面板
            // 渲染，面板的同步翻译读缓存。
            const reqs = [
                ipcAgentRegistryGet({ agentId }),
                ipcProvidersList(),
                ipcAgentRegistryStoredConfigLabels(),
            ] as const;
            const [agentRes, providerRes, labelsRes] = await Promise.all(reqs);
            if (!agentRes.ok) {
                setLoadError(agentRes.error.message);
                return;
            }
            if (labelsRes.ok) {
                primeStoredConfigLabels(labelsRes.data);
            }
            setLoadedAgent(agentRes.data);
            if (!agentRes.data.valid || agentRes.data.definition == null) {
                setInvalidReason(agentRes.data.invalidReason ?? "");
                return;
            }
            const def = agentRes.data.definition;

            const providerRows = (providerRes.ok ? providerRes.data : []).map(
                (p) => ({
                    id: p.id,
                    label: p.displayName,
                })
            );
            setProviders(providerRows);

            // 扁平化：全量加载 savedModels，下拉直接选模型。
            const { models: allModels } = await loadAllModels(providerRows);
            // 三分支：无绑定 / 解析到 / 解析不到但 def.model 有值（保留原绑定，不当无绑定）。
            let pin: ModelPin = null;
            if (def.model != null) {
                const found = allModels.find((m) => m.id === def.model);
                if (found != null)
                    pin = { providerId: found.providerId, modelId: found.id };
                else pin = { unresolved: true, rawId: def.model };
            }
            applyDefinition(def, pin);
        } finally {
            setLoading(false);
        }
    };
    const loadAgentDeps = [agentId, newAgentDraft, loadAllModels, applyDefinition];
    const loadAgent = useCallback(loadAgentImpl, loadAgentDeps);

    useEffect(() => void loadAgent(), [loadAgent]);

    const displayName = name.trim() || coreT({key: "ui.agent.unnamed"});

    // nm-style: keep-local — effect 回调带 deps 且函数体多语句；prettier 强制展开，单行化会改语义
    useEffect(() => {
        if (
            !agentId ||
            invalidReason != null ||
            loadError != null
        ) {
            return;
        }
        nav.navState.editingAgentDisplayName = displayName;
        nav.setAgentEditorTitle?.(displayName);
    }, [agentId, invalidReason, loadError, displayName, nav]);

    // dirty 上报（通用通道 nav.dirtyViews，与 SkillDetailView 同形）：
    // 挂载首跑即写入当前值（自愈异常卸载残留）、dirty 变化持续同步、
    // 卸载时清掉自己的标记。SettingsOverlay 的导航守卫读同一集合。
    //
    // ⚠️ 落点必须在下面三个早返回（!agentId / invalidReason / loadError）之前，
    // 否则违反 hooks 规则。三种早返回态本就不该上报 dirty：那时页面上没有可编辑
    // 表单，标脏只会让「无内容可丢」的页面弹无谓的确认框。
    // nm-style: keep-local — effect 回调带 deps 且函数体多语句；prettier 强制展开，单行化会改语义
    useEffect(() => {
        if (agentId && invalidReason == null && loadError == null) {
            const isDirty = savedBaseline != null && snapshot !== savedBaseline;
            if (isDirty) {
                nav.dirtyViews.add("agentEditor");
            } else {
                nav.dirtyViews.delete("agentEditor");
            }
            return () => {
                nav.dirtyViews.delete("agentEditor");
            };
        }
    }, [agentId, invalidReason, loadError, savedBaseline, snapshot, nav]);

    if (!agentId) {
        return <p className="settings-hint">{coreT({key: "ui.agent.agent_id_missing"})}</p>;
    }

    const handleDeleteBrokenAgent = async () => {
        let location: AgentLocationDto = { layer: "global", id: agentId };
        if (loadedAgent != null) {
            location = AgentDtoCodec.toLocation(loadedAgent);
        }
        const res = await ipcAgentRegistryDelete(location);
        if (res.ok) {
            toastSettingsSuccess(coreT({key: "ui.agent.deleted_done"}));
            nav.pop();
        } else {
            toastSettingsError(res.error.message);
        }
    };

    // nm-style: keep-local — 覆盖保存含 busy 状态与重载，内联进按钮会净增 >12 行
    const handleOverwriteWithDefault = async () => {
        const agent = loadedAgent;
        if (agent == null) {
            return;
        }
        // 失效配置读不到解析后的定义，尽力从 YAML 原文的 name 行保留原显示名。
        const wiredName = agent.source?.match(/^name:\s*(.+)$/m)?.[1]?.trim() ?? "";
        const preservedName = wiredName.replace(/^(["'])(.*)\1$/, "$2").trim() || agentId;
        // 默认模板收核心 model/agent（AgentDefault），主进程经 defaultDefinition 端点返回定义。
        const defRes = await ipcAgentRegistryDefaultDefinition({ preservedName });
        if (!defRes.ok) {
            toastSettingsError(defRes.error.message);
            return;
        }
        const next = agent.with({ definition: defRes.data, valid: true, invalidReason: undefined });
        setSaving(true);
        try {
            const args = { location: AgentDtoCodec.toLocation(agent), agent: AgentDtoCodec.to(next) };
            const saveRes = await ipcAgentRegistryUpdate(args);
            if (saveRes.ok) {
                toastSettingsSuccess(coreT({key: "ui.agent.template_overwritten"}));
                await loadAgent();
            } else {
                toastSettingsError(saveRes.error.message);
            }
        } finally {
            setSaving(false);
        }
    };

    if (invalidReason != null) {
        // 失效文案经挂载期装载的 descriptor 缓存同步取（loadAgent 已 prime）。
        const labels = storedConfigLabelsI18n();
        return (
            <SettingsPanel>
                <div className="settings-error-panel">
                    <p className="settings-error-panel__title">
                        {labels.invalidTitle}
                    </p>
                    <p className="settings-error-panel__message">
                        {invalidReason || labels.configInvalid}
                    </p>
                    <div className="settings-error-panel__actions">
                        <Button variant="secondary" onClick={() => nav.pop()}>
                            {labels.agentBack}
                        </Button>
                        <Button
                            variant="secondary"
                            disabled={saving}
                            onClick={() => void handleOverwriteWithDefault()}
                        >
                            {labels.agentOverwriteDefault}
                        </Button>
                        <Button
                            variant="danger"
                            onClick={() => void handleDeleteBrokenAgent()}
                        >
                            {labels.agentDelete}
                        </Button>
                    </div>
                </div>
            </SettingsPanel>
        );
    }

    if (loadError != null) {
        return (
            <SettingsPanel>
                <div className="settings-error-panel">
                    <p className="settings-error-panel__title">{coreT({key: "ui.agent.load_failed"})}</p>
                    <p className="settings-error-panel__message">{loadError}</p>
                    <div className="settings-error-panel__actions">
                        <Button variant="secondary" onClick={() => nav.pop()}>
                            {coreT({key: "ui.agent.back_to_list"})}
                        </Button>
                        <Button
                            variant="danger"
                            onClick={() => void handleDeleteBrokenAgent()}
                        >
                            {coreT({key: "ui.agent.delete_agent_title"})}
                        </Button>
                    </div>
                </div>
            </SettingsPanel>
        );
    }

    const save = async () => {
        // 布局校验经 IPC 端点（§一表 18 收核心）：IpcResult 转成 buildAgentDefinitionFromForm 的注入通道形态。
        const built = await buildAgentDefinitionFromForm(async (layout: AgentPromptLayout): Promise<PromptLayoutValidation> => {
            const res = await ipcAgentRegistryValidatePromptLayout({ layout });
            return res.ok ? { ok: true, layout: res.data } : { ok: false, message: res.error.message };
        }, {
            name,
            mode,
            maxSteps,
            modelEnabled: false,
            providerId: "",
            savedModelId: "",
            toolsMode,
            toolsSelected,
            systemEnabled,
            systemContent,
            persistEnabled,
            dynamicEnabled,
            workplaceEnabled,
            workplaceAssistantText,
            customAttachEnabled,
            customAttachText,
            skillsEnabled,
            skillsPrefixText: skillsPrefix,
            description,
            persist,
            dynamic,
        });
        if (!built.ok) {
            showToast(built.message);
            return;
        }
        // AgentDefinition.model 是 readonly，绑定只能在构造时挂：
        // 上面传 modelEnabled:false ⇒ built.definition 本就不含 model 键，
        // 「不带 model」分支构造出的整份定义同样不带 model，更新即清除旧绑定。
        let modelPin: string | undefined;
        if (unresolvedId != null && !modelTouchedByUser) {
            // 原绑定在当前列表里不可用（服务商被删 / 列表加载失败），且用户没动过下拉
            // ⇒ 保留原值，不得因为「下拉显示默认(跟随)」就把绑定从库里删掉。
            modelPin = unresolvedId;
        } else if (modelEnabled && savedModelId) {
            modelPin = savedModelId;
        }
        const definition: AgentDefinition = {
            ...built.definition,
            ...(modelPin != null ? { model: modelPin } : {}),
        };
        const base = loadedAgent;
        if (base == null) {
            return;
        }
        const next = base.with({ definition, valid: true, invalidReason: undefined });
        setSaving(true);
        try {
            if (creatingAgent) {
                const insertRes = await ipcAgentRegistryInsert({ agent: AgentDtoCodec.to(next) });
                if (!insertRes.ok) {
                    toastSettingsError(insertRes.error.message);
                    return;
                }
                nav.navState.newAgent = undefined;
                nav.navState.editingAgentId = base.id;
                nav.navState.editingAgentDisplayName = definition.name;
                setLoadedAgent(next);
                setSavedBaseline(snapshot);
                creatingAgentRef.current = false;
                setCreatingAgent(false);
                toastSettingsSuccess(coreT({key: "ui.agent.saved_done"}));
                return;
            }
            const args = { location: AgentDtoCodec.toLocation(base), agent: AgentDtoCodec.to(next) };
            const saveRes = await ipcAgentRegistryUpdate(args);
            if (saveRes.ok) {
                setSavedBaseline(snapshot);
                toastSettingsSuccess(coreT({key: "ui.agent.saved_done"}));
            } else {
                toastSettingsError(saveRes.error.message);
            }
        } finally {
            setSaving(false);
        }
    };

    const promptRegionForm = () => ({
        systemEnabled,
        systemContent,
        persistEnabled,
        dynamicEnabled,
        workplaceEnabled,
        workplaceAssistantText,
        persist,
        dynamic,
    });

    // nm-style: keep-local — 删除须先校验 Prompt 来源，内联进 JSX 会净增 >12 行
    const deletePersist = (textIndex: number) => {
        const nextPersist = deletePersistTextBlock(persist, textIndex);
        const nextForm = { ...promptRegionForm(), persist: nextPersist };
        if (!hasAnyPromptRegionEnabled(promptRegionForm())) {
            setPersist(nextPersist);
            return;
        }
        if (countFormPromptSources(nextForm) < 1) {
            showToast(coreT({key: "ui.agent.prompt_block_min"}));
            return;
        }
        setPersist(nextPersist);
    };

    // nm-style: keep-local — 删除须先校验 Prompt 来源，内联进 JSX 会净增 >12 行
    const deleteDynamic = (index: number) => {
        const nextDynamic = dynamic.filter((_, i) => i !== index);
        const nextForm = { ...promptRegionForm(), dynamic: nextDynamic };
        if (!hasAnyPromptRegionEnabled(promptRegionForm())) {
            setDynamic(nextDynamic);
            return;
        }
        if (countEffectiveFormPromptSources(nextForm) < 1) {
            showToast(coreT({key: "ui.agent.prompt_block_min"}));
            return;
        }
        setDynamic(nextDynamic);
    };

    // 扁平化后只有一个下拉：选「默认(跟随)」或某个具体模型。
    // 空串代表默认(跟随)——与 def.model 缺省语义对齐（buildAgentDefinitionFromForm
    // 只看 modelEnabled + savedModelId，core 零改动）。
    // nm-style: keep-local — 下拉三分支状态机（默认/不可用/具体模型），内联会拆散模型绑定状态
    const handleModelSelect = (id: string) => {
        setModelTouchedByUser(true);
        if (id === "") {
            setModelEnabled(false);
            setModelId("");
            // 用户显式选回「默认(跟随)」= 显式解除绑定，unresolved 提示随之消失。
            setUnresolvedId(null);
            return;
        }
        if (id === UNRESOLVED_MODEL_OPTION_VALUE) {
            // 停在「原绑定不可用」这一项：不清 unresolved，保存继续保留原值。
            setModelEnabled(true);
            return;
        }
        setModelEnabled(true);
        setModelId(id);
        // 改绑成功即清 unresolved：unresolved 态下选一个真实模型，语义与
        // 「选回默认(跟随)」一样是「我主动改绑了」，留着会让三段式 value 的第一段
        // 把下拉重新拉回哨兵项、提示继续宣称「保存将保留原绑定」——而实际落库的是新模型，
        // 用户在 UI 上看不见自己改绑了（CR-F08 / OQ5 默认案：清掉，不拆双 state）。
        setUnresolvedId(null);
        const selected = savedModels.find((m) => m.id === id);
        setProviderId(selected?.providerId ?? "");
    };

    const dirty = savedBaseline != null && snapshot !== savedBaseline;

    const handlePromptTextareaKeyDown = (e: TextareaKeyEvent) => {
        handleMultilineSubmitKeyDown(e, () => void save(), { disabled: saving });
    };

    const renderBlockActions = ({
        index,
        total,
        onMove,
        onDelete,
    }: {
        index: number;
        total: number;
        onMove: (i: number, d: -1 | 1) => void;
        onDelete: (i: number) => void;
    }) => (
        <div className="config-block-card__actions">
            {index > 0 ? (
                <button
                    type="button"
                    className="icon-btn"
                    onClick={() => onMove(index, -1)}
                    aria-label={coreT({key: "ui.common.move_up"})}
                >
                    ↑
                </button>
            ) : null}
            {index < total - 1 ? (
                <button
                    type="button"
                    className="icon-btn"
                    onClick={() => onMove(index, 1)}
                    aria-label={coreT({key: "ui.common.move_down"})}
                >
                    ↓
                </button>
            ) : null}
            <button
                type="button"
                className="icon-btn"
                onClick={() => onDelete(index)}
                aria-label={coreT({key: "ui.common.delete"})}
            >
                ×
            </button>
        </div>
    );


    let modelSelectValue: string;
    if (unresolvedId != null) {
        modelSelectValue = UNRESOLVED_MODEL_OPTION_VALUE;
    } else if (modelEnabled) {
        modelSelectValue = savedModelId;
    } else {
        modelSelectValue = "";
    }

    let editorToolbar: ReactNode = null;
    if (!creatingAgent) {
        editorToolbar = (
            <div className="settings-yaml-links">
                <Button
                    variant="secondary"
                    onClick={() => setConfirmImport(true)}
                >
                    {coreT({key: "ui.agent.import_yaml"})}
                </Button>
                <Button
                    variant="secondary"
                    onClick={() =>
                        void ipcAgentYamlExport({ agentId }).then((r) => {
                            if (r.ok && r.data === "saved")
                                showToast(coreT({key: "ui.agent.yaml_exported"}));
                            else if (!r.ok) showToast(r.error.message);
                        })
                    }
                >
                    {coreT({key: "ui.agent.export_yaml"})}
                </Button>
            </div>
        );
    }

    return (
        <SettingsPanel>
            {loading ? <p className="settings-hint">{coreT({key: "ui.common.loading"})}</p> : null}
            <SettingsFormSection
                title={coreT({key: "ui.nav.agent_settings"})}
                desc={coreT({key: "ui.agent.edit_title", params: {name: displayName, dirty: dirty ? coreT({key: "ui.agent.unsaved_suffix"}) : ""}})}
                toolbar={editorToolbar}
                footer={
                    <Button
                        variant="primary"
                        disabled={saving}
                        onClick={() => void save()}
                    >
                        {saving ? coreT({key: "ui.common.saving"}) : coreT({key: "ui.common.save"})}
                    </Button>
                }
            >
                <SettingsSection title={coreT({key: "ui.agent.basic_info"})}>
                    <SettingsField label={coreT({key: "ui.common.name"})}>
                        <input
                            type="text"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                        />
                    </SettingsField>
                    <SettingsField label={coreT({key: "ui.common.description"})}>
                        <textarea
                            rows={3}
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                            placeholder={coreT({key: "ui.agent.description_hint"})}
                        />
                    </SettingsField>
                    <p className="settings-hint settings-hint--compact">
                        {coreT({key: "ui.agent.description_task_hint"})}
                    </p>
                    <SettingsField label={coreT({key: "ui.agent.scope"})}>
                        <select
                            value={mode}
                            onChange={(e) => setMode(e.target.value as AgentMode)}
                        >
                            {MODE_OPTIONS.map((o) => (
                                <option key={o.value} value={o.value}>
                                    {o.label}
                                </option>
                            ))}
                        </select>
                    </SettingsField>
                </SettingsSection>

                <SettingsSection title={coreT({key: "ui.common.model"})}>
                    <SettingsField label={coreT({key: "ui.agent.model_dedicated"})}>
                        <select
                            value={modelSelectValue}
                            onChange={(e) => handleModelSelect(e.target.value)}
                        >
                            <option value="">{coreT({key: "ui.agent.model_follow_option"})}</option>
                            {unresolvedId != null ? (
                                <option value={UNRESOLVED_MODEL_OPTION_VALUE}>
                                    {coreT({key: "ui.agent.unresolved_model_warn", params: {id: unresolvedId}})}
                                </option>
                            ) : null}
                            {savedModels.map((m) => {
                                const found = providers.find((p) => p.id === m.providerId);
                                const providerLabel = found?.label ?? coreT({key: "ui.provider.unknown_provider"});
                                return (
                                    <option key={m.id} value={m.id}>
                                        {providerLabel} / {m.displayName}
                                    </option>
                                );
                            })}
                        </select>
                    </SettingsField>
                    <p className="settings-hint settings-hint--compact">
                        {coreT({key: "ui.agent.model_follow_hint"})}
                    </p>
                    {unresolvedId != null ? (
                        <p className="settings-hint settings-hint--compact">
                            {coreT({key: "ui.agent.unresolved_model_hint"})}
                        </p>
                    ) : null}
                </SettingsSection>

                <SettingsSection title={coreT({key: "ui.agent.runtime_section"})}>
                    <SettingsField label={PROMPT_REGION_LABELS.maxStepsLabel}>
                        <input
                            type="number"
                            min={1}
                            value={maxSteps}
                            onChange={(e) => setMaxSteps(e.target.value)}
                        />
                    </SettingsField>
                    <p className="settings-hint">{PROMPT_REGION_LABELS.maxStepsHint}</p>
                </SettingsSection>

                <SettingsSection title={coreT({key: "ui.agent.tools_section"})}>
                    <SettingsField label={coreT({key: "ui.agent.tools_mode_label"})}>
                        <select
                            value={toolsMode}
                            onChange={(e) => setToolsMode(e.target.value as ToolsMode)}
                        >
                            {TOOL_MODE_OPTIONS.map((o) => (
                                <option key={o.value} value={o.value}>
                                    {o.label}
                                </option>
                            ))}
                        </select>
                    </SettingsField>
                    {toolsMode !== "default" ? (
                        <SettingsField
                            label={toolsMode === "allow" ? coreT({key: "ui.agent.allowlist_label"}) : coreT({key: "ui.agent.denylist_label"})}
                        >
                            <ToolPolicyPicker
                                selected={toolsSelected}
                                onChange={setToolsSelected}
                            />
                        </SettingsField>
                    ) : (
                        <p className="settings-hint">
                            {coreT({key: "ui.agent.builtin_tools_hint", params: {count: BUILTIN_TOOL_CATALOG.length}})}
                        </p>
                    )}
                </SettingsSection>

                <SettingsSection title={PROMPT_REGION_LABELS.layoutTitle}>
                    <div className="config-block-card__section-head">
                        <span className="config-block-card__section-label">
                            {PROMPT_REGION_LABELS.systemBlocks}
                        </span>
                    </div>
                    <div className="config-block-card config-block-card--prompt">
                        <div className="config-block-card__header">
                            <span className="config-block-card__badge">
                                {PROMPT_REGION_LABELS.system}
                            </span>
                            <span className="config-block-card__meta">
                                {PROMPT_REGION_LABELS.systemPromptTitle}
                            </span>
                            <Switch
                                checked={systemEnabled}
                                onChange={setSystemEnabled}
                                aria-label={PROMPT_REGION_LABELS.enableSystem}
                            />
                        </div>
                        <div className="config-block-card__body">
                            {systemEnabled ? (
                                <SettingsField label={PROMPT_REGION_LABELS.systemContent}>
                                    <PromptCollapsibleField
                                        value={systemContent}
                                        onChange={setSystemContent}
                                        ariaLabel={PROMPT_REGION_LABELS.systemContent}
                                    >
                                        <textarea
                                            rows={4}
                                            value={systemContent}
                                            onChange={(e) => setSystemContent(e.target.value)}
                                            onKeyDown={handlePromptTextareaKeyDown}
                                            placeholder={PROMPT_REGION_LABELS.systemPlaceholder}
                                        />
                                    </PromptCollapsibleField>
                                </SettingsField>
                            ) : (
                                <p className="config-block-card__hint">
                                    {PROMPT_REGION_LABELS.systemDisabledHint}
                                </p>
                            )}
                        </div>
                    </div>

                    {/* 技能索引占位卡：运行时自动注入；总开关关 = 不注入索引且不注册 skill 工具 */}
                    <div className="config-block-card config-block-card--prompt config-block-card--chat-slot">
                        <div className="config-block-card__header config-block-card__header--chat-slot">
                            <span className="config-block-card__badge">
                                {PROMPT_REGION_LABELS.skillsTag}
                            </span>
                            <Switch
                                checked={skillsEnabled}
                                onChange={setSkillsEnabled}
                                aria-label={coreT({key: "ui.agent.skill_injection_toggle"})}
                            />
                        </div>
                        {skillsEnabled ? (
                            <div className="config-block-card__body">
                                <p className="config-block-card__hint">
                                    {PROMPT_REGION_LABELS.skillsReadonlyHint}
                                </p>
                                <SettingsField label={coreT({key: "ui.agent.skills_prefix_label"})}>
                                    <PromptCollapsibleField
                                        value={skillsPrefix}
                                        onChange={setSkillsPrefix}
                                        ariaLabel={coreT({key: "ui.agent.skills_prefix_label"})}
                                    >
                                        <textarea
                                            rows={2}
                                            value={skillsPrefix}
                                            onChange={(e) => setSkillsPrefix(e.target.value)}
                                            placeholder={DEFAULT_SKILLS_INDEX_PREFIX}
                                        />
                                    </PromptCollapsibleField>
                                </SettingsField>
                            </div>
                        ) : null}
                    </div>

                    <AgentWorkplaceBlockCard
                        checked={workplaceEnabled}
                        onChange={(next) => {
                            const patched = withWorkplaceToggle(next, workplaceAssistantText);
                            setWorkplaceEnabled(patched.workplaceEnabled);
                            setWorkplaceAssistantText(patched.workplaceAssistantText);
                        }}
                        assistantText={workplaceAssistantText}
                        onAssistantTextChange={setWorkplaceAssistantText}
                    />

                    <div className="config-block-card__section-head">
                        <span className="config-block-card__section-label">
                            {PROMPT_REGION_LABELS.persistBlocks}
                        </span>
                    </div>
                    <div className="config-block-card config-block-card--prompt">
                        <div className="config-block-card__header">
                            <span className="config-block-card__badge">
                                {PROMPT_REGION_LABELS.persistBlocks}
                            </span>
                            <Switch
                                checked={persistEnabled}
                                onChange={setPersistEnabled}
                                aria-label={PROMPT_REGION_LABELS.enablePersist}
                            />
                        </div>
                        <div className="config-block-card__body">
                            {persistEnabled ? (
                                <>
                                    <div className="config-block-card__section-head">
                                        <span className="config-block-card__section-label">
                                            {coreT({key: "ui.agent.blocks_list_label"})}
                                        </span>
                                        <button
                                            type="button"
                                            className="settings-link-btn"
                                            onClick={() =>
                                                setPersist((prev) => [
                                                    ...prev,
                                                    createDefaultPersistTextBlock(prev.length),
                                                ])
                                            }
                                        >
                                            {coreT({key: "ui.common.add"})}
                                        </button>
                                    </div>
                                    <div
                                        className={
                                            persist.length === 0
                                                ? "config-block-list config-block-list--empty"
                                                : "config-block-list"
                                        }
                                    >
                                        {persist.filter(
                                            (b): b is PersistTextPromptBlock => b.type === "text"
                                        ).length === 0 ? (
                                            <p className="config-block-card__empty-hint">
                                                {PROMPT_REGION_LABELS.emptyPersistHint}
                                            </p>
                                        ) : null}
                                        {persist
                                            .filter(
                                                (b): b is PersistTextPromptBlock => b.type === "text"
                                            )
                                            .map((block, index, textBlocks) => (
                                                <div
                                                    key={`persist-${index}`}
                                                    className="config-block-card config-block-card--prompt"
                                                >
                                                    <div className="config-block-card__header">
                                                        <span className="config-block-card__badge">
                                                            {blockTypeLabel(block.type)}
                                                        </span>
                                                        <span className="config-block-card__meta">
                                                            {block.name}
                                                        </span>
                                                        {renderBlockActions({
                                                            index,
                                                            total: textBlocks.length,
                                                            onMove: (i, d) =>
                                                                setPersist((prev) =>
                                                                    movePersistTextBlock(prev, i, d)
                                                                ),
                                                            onDelete: deletePersist,
                                                        })}
                                                    </div>
                                                    <div className="config-block-card__body">
                                                        <SettingsField label={coreT({key: "ui.common.name"})}>
                                                            <input
                                                                value={block.name}
                                                                onChange={(e) =>
                                                                    setPersist((prev) =>
                                                                        mapPersistTextBlocks(prev, (b, i) =>
                                                                            i === index
                                                                                ? { ...b, name: e.target.value }
                                                                                : b
                                                                        )
                                                                    )
                                                                }
                                                            />
                                                        </SettingsField>
                                                        <SettingsField label={coreT({key: "ui.common.role"})}>
                                                            <select
                                                                value={block.role}
                                                                onChange={(e) =>
                                                                    setPersist((prev) =>
                                                                        mapPersistTextBlocks(prev, (b, i) =>
                                                                            i === index
                                                                                ? {
                                                                                        ...b,
                                                                                        role: e.target
                                                                                            .value as PersistTextPromptBlock["role"],
                                                                                    }
                                                                                : b
                                                                        )
                                                                    )
                                                                }
                                                            >
                                                                {ROLE_OPTIONS.map((o) => (
                                                                    <option key={o.value} value={o.value}>
                                                                        {o.label}
                                                                    </option>
                                                                ))}
                                                            </select>
                                                        </SettingsField>
                                                        <p className="config-block-card__hint">
                                                            {PROMPT_REGION_LABELS.persistRegionHint}
                                                        </p>
                                                        <SettingsField label={coreT({key: "ui.common.content"})}>
                                                            <PromptCollapsibleField
                                                                value={block.content}
                                                                onChange={(content) =>
                                                                    setPersist((prev) =>
                                                                        mapPersistTextBlocks(prev, (b, i) =>
                                                                            i === index ? { ...b, content } : b
                                                                        )
                                                                    )
                                                                }
                                                                ariaLabel={coreT({key: "ui.agent.block_content_aria_persist", params: {name: block.name}})}
                                                            >
                                                                <textarea
                                                                    rows={4}
                                                                    value={block.content}
                                                                    onChange={(e) =>
                                                                        setPersist((prev) =>
                                                                            mapPersistTextBlocks(prev, (b, i) =>
                                                                                i === index
                                                                                    ? { ...b, content: e.target.value }
                                                                                    : b
                                                                            )
                                                                        )
                                                                    }
                                                                />
                                                            </PromptCollapsibleField>
                                                        </SettingsField>
                                                    </div>
                                                </div>
                                            ))}
                                    </div>
                                </>
                            ) : (
                                <p className="config-block-card__hint">
                                    {PROMPT_REGION_LABELS.persistDisabledHint}
                                </p>
                            )}
                        </div>
                    </div>

                    <div className="config-block-card__section-head">
                        <span className="config-block-card__section-label">
                            {PROMPT_REGION_LABELS.chatBlocks}
                        </span>
                    </div>
                    <div className="config-block-card config-block-card--prompt config-block-card--chat-slot">
                        <div className="config-block-card__header config-block-card__header--chat-slot">
                            <span className="config-block-card__badge">
                                {PROMPT_REGION_LABELS.chatTag}
                            </span>
                            <Switch
                                checked={customAttachEnabled}
                                onChange={setCustomAttachEnabled}
                                aria-label={coreT({key: "ui.agent.attach_toggle_label"})}
                            />
                        </div>
                        <div className="config-block-card__body">
                            <p className="config-block-card__hint">
                                {coreT({key: "ui.agent.attach_toggle_hint"})}
                            </p>
                            {customAttachEnabled ? (
                                <SettingsField label={coreT({key: "ui.agent.attach_text_label"})}>
                                    <PromptCollapsibleField
                                        value={customAttachText}
                                        onChange={setCustomAttachText}
                                        ariaLabel={coreT({key: "ui.agent.attach_text_label"})}
                                    >
                                        <textarea
                                            rows={4}
                                            value={customAttachText}
                                            onChange={(e) => setCustomAttachText(e.target.value)}
                                            onKeyDown={handlePromptTextareaKeyDown}
                                            placeholder={coreT({key: "ui.agent.attach_text_hint"})}
                                        />
                                    </PromptCollapsibleField>
                                </SettingsField>
                            ) : null}
                        </div>
                    </div>

                    <div className="config-block-card__section-head">
                        <span className="config-block-card__section-label">
                            {PROMPT_REGION_LABELS.dynamicBlocks}
                        </span>
                    </div>
                    <div className="config-block-card config-block-card--prompt">
                        <div className="config-block-card__header">
                            <span className="config-block-card__badge">
                                {PROMPT_REGION_LABELS.dynamicBlocks}
                            </span>
                            <Switch
                                checked={dynamicEnabled}
                                onChange={setDynamicEnabled}
                                aria-label={PROMPT_REGION_LABELS.enableDynamic}
                            />
                        </div>
                        <div className="config-block-card__body">
                            {dynamicEnabled ? (
                                <>
                                    <div className="config-block-card__section-head">
                                        <span className="config-block-card__section-label">
                                            {coreT({key: "ui.agent.blocks_list_label"})}
                                        </span>
                                        <button
                                            type="button"
                                            className="settings-link-btn"
                                            onClick={() =>
                                                setDynamic((prev) => [
                                                    ...prev,
                                                    createDefaultDynamicTextBlock(prev.length),
                                                ])
                                            }
                                        >
                                            {coreT({key: "ui.common.add"})}
                                        </button>
                                    </div>
                                    <div
                                        className={
                                            dynamic.length === 0
                                                ? "config-block-list config-block-list--empty"
                                                : "config-block-list"
                                        }
                                    >
                                        {dynamic.length === 0 ? (
                                            <p className="config-block-card__empty-hint">
                                                {PROMPT_REGION_LABELS.emptyDynamicHint}
                                            </p>
                                        ) : null}
                                        {dynamic.map((block, index) => (
                                            <div
                                                key={`dynamic-${index}`}
                                                className="config-block-card config-block-card--prompt"
                                            >
                                                <div className="config-block-card__header">
                                                    <span className="config-block-card__badge">
                                                        {blockTypeLabel(block.type)}
                                                    </span>
                                                    <span className="config-block-card__meta">
                                                        {block.name}
                                                    </span>
                                                    {renderBlockActions({
                                                        index,
                                                        total: dynamic.length,
                                                        onMove: (i, d) =>
                                                            setDynamic((prev) => {
                                                                const next = [...prev];
                                                                const target = i + d;
                                                                if (target < 0 || target >= next.length)
                                                                    return prev;
                                                                const tmp = next[target]!;
                                                                next[target] = next[i]!;
                                                                next[i] = tmp;
                                                                return next;
                                                            }),
                                                        onDelete: deleteDynamic,
                                                    })}
                                                </div>
                                                <div className="config-block-card__body">
                                                    <SettingsField label={coreT({key: "ui.common.name"})}>
                                                        <input
                                                            value={block.name}
                                                            onChange={(e) =>
                                                                setDynamic((prev) =>
                                                                    prev.map((b, i) =>
                                                                        i === index
                                                                            ? { ...b, name: e.target.value }
                                                                            : b
                                                                    )
                                                                )
                                                            }
                                                        />
                                                    </SettingsField>
                                                    <SettingsField label={coreT({key: "ui.common.role"})}>
                                                        <select
                                                            value={block.role}
                                                            onChange={(e) =>
                                                                setDynamic((prev) =>
                                                                    prev.map((b, i) =>
                                                                        i === index
                                                                            ? {
                                                                                    ...b,
                                                                                    role: e.target
                                                                                        .value as DynamicPromptBlock["role"],
                                                                                }
                                                                            : b
                                                                    )
                                                                )
                                                            }
                                                        >
                                                            {ROLE_OPTIONS.map((o) => (
                                                                <option key={o.value} value={o.value}>
                                                                    {o.label}
                                                                </option>
                                                            ))}
                                                        </select>
                                                    </SettingsField>
                                                    <SettingsField label={coreT({key: "ui.common.content"})}>
                                                        <PromptCollapsibleField
                                                            value={block.content}
                                                            onChange={(content) =>
                                                                setDynamic((prev) =>
                                                                    prev.map((b, i) =>
                                                                        i === index ? { ...b, content } : b
                                                                    )
                                                                )
                                                            }
                                                            ariaLabel={coreT({key: "ui.agent.block_content_aria_dynamic", params: {name: block.name}})}
                                                        >
                                                            <PromptMacroTextarea
                                                                textareaRef={
                                                                    insertIndex === index
                                                                        ? dynamicTextareaRef
                                                                        : inactiveDynamicTextareaRef
                                                                }
                                                                rows={4}
                                                                value={block.content}
                                                                onFocus={() => setInsertIndex(index)}
                                                                onKeyDown={handlePromptTextareaKeyDown}
                                                                onChange={(content) =>
                                                                    setDynamic((prev) =>
                                                                        prev.map((b, i) =>
                                                                            i === index ? { ...b, content } : b
                                                                        )
                                                                    )
                                                                }
                                                            />
                                                        </PromptCollapsibleField>
                                                    </SettingsField>
                                                    <div className="config-dep-chips">
                                                        <span className="config-block-card__hint">
                                                            {coreT({key: "ui.agent.macro_prefix"})}
                                                        </span>
                                                        {PROMPT_INSERTABLE_MACROS.map((macro) => (
                                                            <button
                                                                key={macro.token}
                                                                type="button"
                                                                className="config-dep-chip"
                                                                onClick={() => {
                                                                    // 宏插入：记下插入位置，按当前光标选区插入 token，下一帧把焦点与选区回填到插入点之后。
                                                                    setInsertIndex(index);
                                                                    const textarea = insertIndex === index ? dynamicTextareaRef.current : null;
                                                                    const {next, selection: nextSelection} = insertTextAtSelection(
                                                                        block.content,
                                                                        {start: textarea?.selectionStart ?? block.content.length, end: textarea?.selectionEnd ?? block.content.length},
                                                                        macro.token
                                                                    );
                                                                    setDynamic((prev) =>
                                                                        prev.map((b, i) => (i === index ? {...b, content: next} : b))
                                                                    );
                                                                    requestAnimationFrame(() => {
                                                                        const el = dynamicTextareaRef.current;
                                                                        el?.focus();
                                                                        el?.setSelectionRange(nextSelection.start, nextSelection.end);
                                                                    });
                                                                }}
                                                            >
                                                                {macro.label}
                                                            </button>
                                                        ))}
                                                    </div>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </>
                            ) : (
                                <p className="config-block-card__hint">
                                    {PROMPT_REGION_LABELS.dynamicDisabledHint}
                                </p>
                            )}
                        </div>
                    </div>
                </SettingsSection>
            </SettingsFormSection>
            <ConfirmModal
                open={confirmImport}
                title={coreT({key: "ui.agent.import_yaml"})}
                message={coreT({key: "ui.agent.yaml_import_confirm"})}
                onConfirm={() => {
                    setConfirmImport(false);
                    void ipcAgentYamlImport({ agentId }).then((r) => {
                        if (r.ok && r.data === "imported") {
                            void loadAgent();
                            showToast(coreT({key: "ui.agent.yaml_imported"}));
                        } else if (!r.ok) {
                            showToast(r.error.message);
                        }
                    });
                }}
                onCancel={() => setConfirmImport(false)}
            />
        </SettingsPanel>
    );
}
