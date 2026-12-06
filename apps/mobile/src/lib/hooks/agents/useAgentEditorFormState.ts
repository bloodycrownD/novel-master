/**
 * AgentEditorForm 的状态容器（comp-rest/C-3 拆分）：
 * - 原先 20 个表单字段 useState 收敛为单个 form state 对象，
 *   formSnapshotJson 直接收这个对象，不再逐字段拼入参；
 * - providers/savedModels 装载、保存基线（savedBaseline）、加载与损坏配置
 *   状态、persist/dynamic 块级编辑操作都在这里；
 * - 组件层只保留确认弹窗/导航/toast 编排与渲染。
 * 行为零变化：dirty 仍为渲染期同步派生（savedBaseline vs snapshot）。
 */
import {useCallback, useMemo, useRef, useState} from 'react';
import {type AgentDefinition} from '@novel-master/core/agent';
import {BuiltinTools, ToolRegistry} from '@novel-master/core';
import type {DynamicPromptBlock} from '@novel-master/core/prompt';
import type {PersistPromptBlock} from '@novel-master/core/prompt';
import {DEFAULT_SKILLS_INDEX_PREFIX} from '@novel-master/core/prompt';
import {AgentEditorState, type AgentEditorFormInput} from '@/lib/logic/agents/agent-editor-state';
import {AgentToolCatalog} from '@/lib/logic/agents/agent-tool-catalog';
import * as storedConfig from '@novel-master/core/stored-config-validity';
import {SavedModelDisplayName} from '@novel-master/core/provider';
import {type AppError, Result} from '@novel-master/core/errors';

import type {AgentsService} from '@/lib/service/service-set.port';
import {coreT} from '@/i18n/core';

/** savedList Ok 分支返回数组的元素类型（扁平化后「专属模型」下拉的数据源）。 */
type SavedModelEntry = Extract<Awaited<ReturnType<AgentsService['providerModels']['selectableList']>>, {ok: true}>['value'][number];

/**
 * 「原绑定模型当前不可用」置顶占位项的 option value（照桌面
 * AgentEditorView 的哨兵写法）：用哨兵串而非真实 modelId，不与任何
 * savedModel 撞值；占位项被选中 = 保留原绑定。
 */
const UNRESOLVED_MODEL_OPTION_VALUE = '__unresolved_original_model__';

type SavedProviderOption = {
    id: string;
    label: string;
    protocol: string;
};

type InvalidAgentConfig = {
    code: storedConfig.StoredConfigInvalidCode;
    message: string;
};

type InvalidConfigState = InvalidAgentConfig | null;

/** 表单全量状态：AgentEditorFormInput 的可变数组、必有字段版本（制控输入直接用）。 */
export type AgentEditorFormState = Omit<AgentEditorFormInput, 'persist' | 'dynamic' | 'customAttachEnabled' | 'customAttachText' | 'skillsEnabled' | 'skillsPrefixText' | 'description'> & {
    customAttachEnabled: boolean;
    customAttachText: string;
    skillsEnabled: boolean;
    skillsPrefixText: string;
    description: string;
    persist: PersistPromptBlock[];
    dynamic: DynamicPromptBlock[];
};

/** patch 入参：不含 persist/dynamic（这两个走函数式 setPersist/setDynamic）。 */
export type AgentEditorFormPatch = Partial<Omit<AgentEditorFormInput, 'persist' | 'dynamic'>>;

// 偏离登记：文件名 useAgentEditorFormState 是 React hook 名（hook 豁免收口且不能当 namespace 名），
// helper 按内容主体（表单状态构建/映射）起名 AgentEditorFormState，与本文件同名 type 值/类型空间分离共存。
export namespace AgentEditorFormState {
    export function createInitialFormState(): AgentEditorFormState {
        return {
            name: '',
            mode: 'all',
            maxSteps: '20',
            modelEnabled: false,
            providerId: '',
            savedModelId: '',
            toolsMode: 'default',
            toolsSelected: [],
            systemEnabled: false,
            systemContent: '',
            persistEnabled: false,
            dynamicEnabled: false,
            workplaceEnabled: false,
            workplaceAssistantText: '',
            customAttachEnabled: false,
            customAttachText: '',
            // 技能能力总开关（缺省开）：关 = 不注入技能索引且不注册 skill 工具。
            skillsEnabled: true,
            // 技能索引前缀语（索引段首行，缺省默认文案）。
            skillsPrefixText: DEFAULT_SKILLS_INDEX_PREFIX,
            // 人类可读的 agent 描述（对应域 description，多行文本）。
            description: '',
            persist: [],
            dynamic: [],
        };
    }

    /**
   * 同步把 definition 映射为完整表单状态（不经 registry/providers 装载）。
   * 只读详情（内置 general）用出厂定义常量直接初始化表单走这里；
   * loadAgent 路径复用同一映射后再异步回填模型三件套，两路不漂移。
   */
    export function formStateFromDefinition(def: AgentDefinition): AgentEditorFormState {
        const promptForm = AgentEditorState.definitionToForm(def);
        const toolsWire = AgentToolCatalog.toolsSelectionFromDefinition(def);
        return {
            ...AgentEditorFormState.createInitialFormState(),
            name: def.name,
            mode: def.mode ?? 'all',
            maxSteps: String(def.runtime?.maxSteps ?? 20),
            // 模型三件套先按 wire 简单回填；loadAgent 路径在 savedModels 装载后
            // 会再精确覆盖（providerId 需查表），只读路径则不 pin（false/''）。
            modelEnabled: Boolean(def.model),
            providerId: '',
            savedModelId: def.model ?? '',
            systemEnabled: promptForm.systemEnabled,
            systemContent: promptForm.systemContent,
            persistEnabled: promptForm.persistEnabled,
            dynamicEnabled: promptForm.dynamicEnabled,
            workplaceEnabled: promptForm.workplaceEnabled,
            workplaceAssistantText: promptForm.workplaceAssistantText,
            customAttachEnabled: promptForm.customAttachEnabled ?? false,
            customAttachText: promptForm.customAttachText ?? '',
            skillsEnabled: promptForm.skillsEnabled ?? true,
            skillsPrefixText: promptForm.skillsPrefixText ?? DEFAULT_SKILLS_INDEX_PREFIX,
            description: promptForm.description ?? '',
            persist: [...promptForm.persist],
            dynamic: [...promptForm.dynamic],
            toolsMode: toolsWire.mode,
            toolsSelected: [...toolsWire.selected],
        };
    }

    export function agentDisplayNameFromWire(raw: unknown, id: string): string {
        if (raw != null && typeof raw === 'object' && 'name' in raw && typeof (raw as {name: unknown}).name === 'string') {
            const trimmed = (raw as {name: string}).name.trim();
            if (trimmed.length > 0) {
                return trimmed;
            }
        }
        return id;
    }
}

/**
 * 导出 hook（4 参：id/agents/toast/可选定义）。
 * `initialDefinition` 为出厂定义直填（内置 general 只读详情）：同步初始化、无加载态。
 *
 * 2026-12-04 去「保存」按钮改「改了就存」：表单状态镜像进 formRef（同步推进，
 * 排队中的下一次提交能看到上一次已并入的字段），新增 commitForm（构建整份定义
 * → 校验 → upsert → 落基线）与 commitOptimistic（乐观并入 + 失败回滚，给按钮类
 * 离散操作）。失败沿 Result 交调用方 toast，hook 自己不弹提示。
 */
// nm-style: keep-public — React hook 状态边界（300 行表单状态机，comp-rest/C-3 有意拆分的独立状态容器；内联会把 AgentEditorForm 推回拆分前的巨石组件）
export function useAgentEditorFormState(agentId: string, agents: AgentsService, initialDefinition?: AgentDefinition) {
    const [form, setForm] = useState<AgentEditorFormState>(() => (initialDefinition ? AgentEditorFormState.formStateFromDefinition(initialDefinition) : AgentEditorFormState.createInitialFormState()));
    /** 当拍表单镜像：异步提交回调与乐观并入都读它，不依赖 React 渲染节拍。 */
    const formRef = useRef(form);
    /** 表单状态唯一入口：镜像先推进再 setState（排队提交的一致性靠它）。 */
    const applyForm = useCallback((next: AgentEditorFormState) => {
        formRef.current = next;
        setForm(next);
    }, []);
    const [providers, setProviders] = useState<SavedProviderOption[]>([]);
    const [savedModels, setSavedModels] = useState<SavedModelEntry[]>([]);
    const [savedBaseline, setSavedBaseline] = useState<string | null>(null);
    /** def.model 有值但不在可选列表（已关闭 / 已不存在 / 列表加载失败）时的原绑定信息；null = 无 unresolved。 */
    const [unresolvedModel, setUnresolvedModel] = useState<{rawId: string; label: string; help: string} | null>(null);
    /** 用户是否显式动过「专属模型」下拉（动过之后提交不再自动保留 unresolved 原值，对齐桌面）。 */
    const [modelTouchedByUser, setModelTouchedByUser] = useState(false);
    // 直填路径首帧即有数据，不走 loading；依赖拉取的路径保持原加载态。
    const [loading, setLoading] = useState(initialDefinition == null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [invalidConfig, setInvalidConfig] = useState<InvalidConfigState>(null);
    const [displayName, setDisplayName] = useState<string | null>(null);
    const [recovering, setRecovering] = useState(false);

    /** 编辑态整份提交：构建定义并校验（名称/工作区文案/提示词源数/布局/模型 UUID）→ upsert → 并入表单 + 落基线。 */
    const commitForm = useCallback(async (nextForm: AgentEditorFormState): Promise<Result<void, Error>> => {
        const built = AgentEditorState.buildAgentDefinitionFromForm(nextForm);
        if (!built.ok) {
            return Result.err(new Error(built.message));
        }
        try {
            const probe = new ToolRegistry();
            BuiltinTools.register(probe);
            await agents.registry.upsert(agentId, built.definition, {
                registeredToolNames: probe.list(),
            });
        } catch (error) {
            return Result.err(error instanceof Error ? error : new Error(String(error)));
        }
        applyForm(nextForm);
        setSavedBaseline(AgentEditorState.formSnapshotJson(nextForm));
        return Result.ok(undefined);
    }, [agents, agentId, applyForm]);

    /** 按钮类离散操作（增删块 / 移动 / 工具勾选）的乐观提交：先并入镜像与界面，失败回滚到前值。 */
    const commitOptimistic = useCallback(async (mutate: (prev: AgentEditorFormState) => AgentEditorFormState): Promise<Result<void, Error>> => {
        const previous = formRef.current;
        const nextForm = mutate(previous);
        applyForm(nextForm);
        const result = await commitForm(nextForm);
        // 回滚只在镜像未被并发提交推进时执行，避免吃掉排队中的其它字段变更。
        if (!result.ok && formRef.current === nextForm) {
            applyForm(previous);
        }
        return result;
    }, [commitForm]);

    /**
     * persist 块的函数式更新：更新返回同引用时保持 form 引用不变，
     * 维持原先 setState 同引用 bail-out 的渲染语义。
     */
    // nm-style: keep-local — React hook：多行回调 + deps 无法单行（prettier@80 必折行）
    const setPersist = useCallback((apply: (prev: PersistPromptBlock[]) => PersistPromptBlock[]) => {
        const next = apply(formRef.current.persist);
        if (next === formRef.current.persist) {
            return;
        }
        applyForm({...formRef.current, persist: next});
    }, [applyForm]);

    // nm-style: keep-local — React hook：多行回调 + deps 无法单行（prettier@80 必折行）
    const setDynamic = useCallback((apply: (prev: DynamicPromptBlock[]) => DynamicPromptBlock[]) => {
        const next = apply(formRef.current.dynamic);
        if (next === formRef.current.dynamic) {
            return;
        }
        applyForm({...formRef.current, dynamic: next});
    }, [applyForm]);

    // formSnapshotJson 只收一个 state 对象；mode 等全部字段纳入依赖
    // （原实现依赖数组漏了 mode，收敛后顺带修正）。
    const snapshot = useMemo(() => AgentEditorState.formSnapshotJson(form), [form]);

    // 渲染期同步派生：与 snapshot 同帧计算，外部「有未保存的更改」标记不依赖
    // effect 时序（全屏保存回填、表单保存后均与内容同帧刷新）；effect 仅向
    // 外层同步 useUnsavedGuard 需要的脏状态。
    const isDirty = savedBaseline != null && snapshot !== savedBaseline;

    // nm-style: keep-local — React hook：多行回调 + deps 无法单行（prettier@80 必折行）
    const loadProviders = useCallback(async () => {
        const loaded = await agents.providers.list();
        if (!loaded.ok) return Result.err(loaded.error);
        const list = loaded.value;
        const options = list.map(p => ({
            id: p.id,
            label: p.displayName,
            protocol: p.protocol,
        }));
        setProviders(options);
        return Result.ok(list);
    }, [agents]);

    // 扁平化：聚合所有服务商下的可选模型（selectableList 仅启用），供「专属模型」
    // 下拉直接选。替代旧的「服务商二级联动」UI——模型 label 已含服务商前缀，无需单独选服务商。
    // nm-style: keep-local — React hook：多行回调 + deps 无法单行（prettier@80 必折行）
    const loadAllSavedModels = useCallback(async (): Promise<Result<SavedModelEntry[], AppError>> => {
        const loaded = await agents.providers.list();
        if (!loaded.ok) return Result.err(loaded.error);
        const list = loaded.value;
        const lists = list.map(p => agents.providerModels.selectableList(p.id));
        const all = await Promise.all(lists);
        // 已知失败沿 Result 接力（错误通道迁移四期）：首个失败服务商即短路，
        // 与旧解包抛错同口径（收口在 loadAgentImpl 的 !ok 分支）。
        const flat: SavedModelEntry[] = [];
        for (const r of all) {
            if (!r.ok) return Result.err(r.error);
            flat.push(...r.value);
        }
        setSavedModels(flat);
        return Result.ok(flat);
    }, [agents]);

    // nm-style: keep-local — 回调承载定义 → 表单/基线映射的状态链，内联回 useCallback 会让调用参数跨行
    const fillForm = async (def: AgentDefinition): Promise<Result<void, AppError>> => {
        // 字段映射与只读直填同源（formStateFromDefinition）；模型三件套
        // 在下方 savedModels 装载后精确覆盖（providerId 依赖查表）。
        const promptForm = AgentEditorState.definitionToForm(def);
        const toolsWire = AgentToolCatalog.toolsSelectionFromDefinition(def);
        applyForm({...formRef.current, ...AgentEditorFormState.formStateFromDefinition(def)});
        // 扁平化：一次性加载全服务商可选模型（仅启用），下拉直接选模型，不再二级联动。
        await loadProviders();
        const allModels = await loadAllSavedModels();
        const modelEnabledWire = Boolean(def.model);
        let baselineProviderId = '';
        let baselineSavedModelId = '';
        let unresolved: {rawId: string; label: string; help: string} | null = null;
        if (modelEnabledWire && def.model) {
            const saved = allModels.ok ? allModels.value.find(m => m.id === def.model) : undefined;
            if (saved) {
                baselineProviderId = saved.providerId;
                baselineSavedModelId = def.model;
            } else {
                // 原绑定不在可选列表（已关闭 / 已不存在 / 列表加载失败）：基线与表单都
                // 保留原 id，不当成「未绑定」清掉（对齐桌面 unresolved 机制）；展示层
                // 不区分关闭与删除，占位项统一显示「模型不存在」。
                baselineSavedModelId = def.model;
                unresolved = {
                    rawId: def.model,
                    label: coreT({key: "ui.provider.model_missing"}),
                    help: coreT({key: "ui.agent.unresolved_model_warn", params: {id: def.model}}),
                };
            }
        }
        // 跟随聊天模型时下拉停在「默认(跟随)」，不预填具体模型。
        applyForm({...formRef.current, modelEnabled: modelEnabledWire, providerId: baselineProviderId, savedModelId: baselineSavedModelId});
        setUnresolvedModel(unresolved);
        setModelTouchedByUser(false);
        const baseline = AgentEditorState.formSnapshotJson({
            name: def.name,
            maxSteps: String(def.runtime?.maxSteps ?? 20),
            modelEnabled: modelEnabledWire,
            providerId: baselineProviderId,
            savedModelId: baselineSavedModelId,
            toolsMode: toolsWire.mode,
            toolsSelected: [...toolsWire.selected],
            ...promptForm,
            // 基线侧必须显式带 mode（对齐 formStateFromDefinition 的口径）：
            // core 的 formSnapshotJson 已把 mode 无条件纳入输出，此处不传 ⇒
            // 基线 JSON 缺 mode 键、实时快照有 mode ⇒ 打开即显示「未保存」。
            // ⚠️ 必须放在 `...promptForm` **之后**：`definitionToForm` 已经带了
            // `mode: def.mode ?? "all"`，写在前面会被展开覆盖（TS2783）。
            mode: def.mode ?? 'all',
            persist: [...promptForm.persist],
        });
        // 列表加载失败 ≠ 无绑定：基线仍按 def.model 落，错误沿返回值上报（裁定 C）。
        setSavedBaseline(baseline);
        if (!allModels.ok) return Result.err(allModels.error);
        return Result.ok(undefined);
    };
    const populateFormFromDefinition = useCallback(fillForm, [loadProviders, loadAllSavedModels]);

    // nm-style: keep-local — 回调承载 Agent 配置装载与损坏分支的状态机，内联回 useCallback 会让调用参数跨行
    const loadAgentImpl = async () => {
        setLoading(true);
        setLoadError(null);
        setInvalidConfig(null);
        setDisplayName(null);
        try {
            const raw = await agents.registry.getRawWire(agentId);
            if (raw === null) {
                setLoadError(coreT({key: "ui.agent.not_found", params: {agent_id: agentId}}));
                return;
            }
            const health = storedConfig.AgentDefinitionWire.assess(raw);
            if (health.status === 'invalid') {
                setDisplayName(AgentEditorFormState.agentDisplayNameFromWire(raw, agentId));
                setInvalidConfig({code: health.code, message: health.message});
                return;
            }
            const populated = await populateFormFromDefinition(health.value);
            // 已知失败收 loadError（错误通道迁移四期）：与旧 catch 的 message 口径一致。
            if (!populated.ok) {
                setLoadError(populated.error.message);
                return;
            }
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            setLoadError(message);
        } finally {
            setLoading(false);
        }
    };
    const loadAgent = useCallback(loadAgentImpl, [agentId, populateFormFromDefinition, agents]);

    // 块级操作保持拆分前的普通函数形态（每帧重建，闭包读当前渲染帧的 form）。

    // 扁平化后只有一个下拉：选「默认(跟随)」、占位项或某个具体模型。
    // 空串代表默认(跟随)——与 def.model 缺省语义对齐（commitForm 构建定义
    // 只看 modelEnabled + savedModelId，core 零改动）。
    // 编辑态即选即存（commitOptimistic：乐观并入，失败回滚）；失败沿 Result 交行组件 toast。
    // nm-style: keep-local — React hook：多行回调 + deps 无法单行（prettier@80 必折行）
    const commitModelSelect = useCallback(
        (id: string): Promise<Result<void, Error>> => {
            setModelTouchedByUser(true);
            const previous = formRef.current;
            let nextForm: AgentEditorFormState;
            if (id === '') {
                nextForm = {...previous, modelEnabled: false, savedModelId: ''};
                setUnresolvedModel(null);
            } else if (id === UNRESOLVED_MODEL_OPTION_VALUE) {
                // 停在「原绑定不可用」占位项 = 保留原绑定：不清 unresolved，
                // savedModelId 保持原 id，提交原样落回（照桌面哨兵语义）。
                nextForm = {...previous, modelEnabled: true};
            } else {
                const selected = savedModels.find(m => m.id === id);
                nextForm = {...previous, modelEnabled: true, savedModelId: id, providerId: selected?.providerId ?? ''};
                // 改绑成功即清 unresolved（对齐桌面：选真实模型 = 主动改绑）。
                setUnresolvedModel(null);
            }
            return commitOptimistic(() => nextForm);
        },
        [commitOptimistic, savedModels],
    );

    // 重复计数与 ModelPickerModal 同口径：按 providerId+modelName 统计。
    // 不能只按 modelName 全局计数——同一模型名挂在两个服务商下时各算一条，
    // 否则会误判重复、每行都露出与模型名相同的 vendorModelId 副标题，
    // 看起来像一行展示了两个模型 id。
    // nm-style: keep-local — React hook：多行回调 + deps 无法单行（prettier@80 必折行）
    const modelNameCounts = useMemo(() => {
        const counts = new Map<string, number>();
        for (const model of savedModels) {
            const key = `${model.providerId}\0${model.modelName}`;
            counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        return counts;
    }, [savedModels]);
    // 下拉选项：「默认(跟随)」恒在首位，后面是全服务商可选模型（label 含服务商前缀，
    // 按字母排序与工作区模型下拉一致）；unresolved 未动过时置顶插占位项（已关闭 /
    // 已不存在），选中 = 保留原绑定。
    // nm-style: keep-local — React hook：多行回调 + deps 无法单行（prettier@80 必折行）
    const modelSelectOptions = useMemo(() => {
        const modelOptions = savedModels
            .map(m => {
                const found = providers.find(p => p.id === m.providerId);
                const providerLabel = found?.label ?? coreT({key: "ui.provider.unknown_provider"});
                return {
                    value: m.id,
                    label: SavedModelDisplayName.format(providerLabel, m.modelName),
                    help: (modelNameCounts.get(`${m.providerId}\0${m.modelName}`) ?? 0) > 1 ? m.vendorModelId : undefined,
                };
            })
            .sort((a, b) => a.label.localeCompare(b.label));
        const follow = {value: '', label: coreT({key: "ui.agent.model_follow_option"})};
        const unresolvedOption = unresolvedModel != null && !modelTouchedByUser ? {value: UNRESOLVED_MODEL_OPTION_VALUE, label: unresolvedModel.label, help: unresolvedModel.help} : null;
        return unresolvedOption ? [follow, unresolvedOption, ...modelOptions] : [follow, ...modelOptions];
    }, [savedModels, providers, modelNameCounts, unresolvedModel, modelTouchedByUser]);

    // 下拉显示值：unresolved 态（未动过）停在哨兵占位项，否则停在表单值——
    // 表单 savedModelId 在 unresolved 下保留的是原 id，不在选项里，直接传会让
    // 下拉落空。
    const modelSelectValue = unresolvedModel != null && !modelTouchedByUser ? UNRESOLVED_MODEL_OPTION_VALUE : form.savedModelId;

    return {
        // 表单值（单对象）与更新入口
        form,
        formRef,
        applyForm,
        setDynamic,
        // 整份提交与乐观提交（编辑态「改了就存」的两条通道）
        commitForm,
        commitOptimistic,
        // 块级操作（乐观并入，失败回滚；失败沿 Result 交调用方 toast）
        movePersist: (textIndex: number, dir: -1 | 1) => commitOptimistic(prev => ({...prev, persist: AgentEditorState.movePersistTextBlock(prev.persist, textIndex, dir)})),
        moveDynamic: (index: number, dir: -1 | 1) => commitOptimistic(prev => {
            const next = [...prev.dynamic];
            const target = index + dir;
            if (target < 0 || target >= next.length) {
                return prev;
            }
            const tmp = next[target]!;
            next[target] = next[index]!;
            next[index] = tmp;
            return {...prev, dynamic: next};
        }),
        deletePersist: (textIndex: number) => {
            const nextForm = {...formRef.current, persist: AgentEditorState.deletePersistTextBlock(formRef.current.persist, textIndex)};
            if (!AgentEditorState.hasAnyPromptRegionEnabled(formRef.current)) {
                return commitOptimistic(() => nextForm);
            }
            if (AgentEditorState.countFormPromptSources(nextForm) < 1) {
                return Promise.resolve(Result.err(new Error(coreT({key: "ui.agent.prompt_block_min"}))));
            }
            return commitOptimistic(() => nextForm);
        },
        deleteDynamic: (index: number) => commitOptimistic(prev => ({...prev, dynamic: prev.dynamic.filter((_, i) => i !== index)})),
        addPersistTextBlock: () => commitOptimistic(prev => ({...prev, persist: [...prev.persist, AgentEditorState.createDefaultPersistTextBlock(prev.persist.length)]})),
        addDynamicBlock: () => commitOptimistic(prev => ({...prev, dynamic: [...prev.dynamic, AgentEditorState.createDefaultDynamicTextBlock(prev.dynamic.length)]})),
        // 模型下拉
        commitModelSelect,
        modelSelectOptions,
        modelSelectValue,
        modelTouchedByUser,
        savedModels,
        providers,
        // dirty 链路
        snapshot,
        isDirty,
        savedBaseline,
        setSavedBaseline,
        // 加载与损坏配置状态
        loadAgent,
        loading,
        loadError,
        invalidConfig,
        displayName,
        recovering,
        setRecovering,
    };
}
