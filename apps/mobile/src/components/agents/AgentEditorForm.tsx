/**
 * Agent definition editor: name, model pin, maxSteps, three-region prompt layout.
 *
 * comp-rest/C-3 拆分：表单状态收拢在 useAgentEditorFormState（单 form state
 * 对象），各表单 section 子组件在 ./agent-editor/ 下，样式在
 * agent-editor-form.styles.ts。本文件只保留确认弹窗/导航/toast 编排与组装。
 * 新建态（无 agentId）是前端草稿表单，字段只改本地状态，底部「保存」才 insert；
 * 编辑态「改了就存」（已去「保存」按钮）：偏好行 commit 模式逐字段落库
 * （跨字段校验失败由行组件回滚乐观值并 toast 原因），块级按钮操作乐观
 * 并入 + 失败回滚，动态区内容键入流去抖提交、全屏编辑退出即回填提交。
 */
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Text} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';

// nm-style: keep-local — 本文件的具名导入（core/config-forms 名称较长）单行化后均超 80 列，
// prettier 必拆回；按可读性保留拆行。
import {AgentEditorState, PROMPT_REGION_LABELS} from '@/lib/logic/agents/agent-editor-state';
import {Result, SerializationParseText} from '@novel-master/core/common';

import {promptEditorOnSavedSlot} from '@/lib/hooks/prompt/prompt-editor-callback';
import {Container} from '@/lib/container';
import {useToast, type ToastContextValue} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {AgentDefault, AGENT_LIST_LABELS, STORED_CONFIG_LABELS, StoredConfigLabels, type AgentDefinition, type AgentMode, type StoredConfigLabelDescriptors} from '@novel-master/core/model/agent';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';
import {SettingsCard} from '@/ui/preference-row/SettingsCard';
import {SettingsFooter} from '@/ui/preference-row/SettingsFooter';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import type {Preference} from '@/lib/logic/preference/preference-value';

import {AgentEditorBasicSection} from './agent-editor/AgentEditorBasicSection';
import {AgentEditorInvalidCard} from './agent-editor/AgentEditorInvalidCard';
import {AgentEditorModelSection} from './agent-editor/AgentEditorModelSection';
import {AgentEditorToolsSection} from './agent-editor/AgentEditorToolsSection';
import {PromptLayoutSection} from './agent-editor/PromptLayoutSection';
import {styles} from '@/styles/components/agents/agent-editor/agent-editor-form.styles';
import {AgentEditorFormState, useAgentEditorFormState} from '@/lib/hooks/agents/useAgentEditorFormState';
import {coreT} from '@/lib/utils/i18n/core';
import {AppConfirm} from '@/lib/app-confirm';

type StackNav = NativeStackNavigationProp<RootStackParamList>;

const AGENT_CONFIG_LABELS: StoredConfigLabelDescriptors = {
    invalidReason: StoredConfigLabels.invalidReason,
    ...STORED_CONFIG_LABELS,
    ...AGENT_LIST_LABELS,
};

type Props = {
    /** 缺省 = 新建模式：表单只存在前端状态，点保存才 insert。 */
    agentId?: string;
    /** 新建模式预填的默认作用域。 */
    mode?: AgentMode;
    onDirtyChange?: (dirty: boolean) => void;
    onSaved?: () => void | Promise<void>;
    /**
   * 只读形态（内置 general sentinel）：以 initialDefinition 同步直填表单，
   * 跳过服务拉取；全部控件禁用灰显、无任何提交通路，dirty 恒为 false
   * （savedBaseline 保持 null 且无输入通路）。
   */
    readOnly?: boolean;
    /** 只读形态的表单数据源（出厂定义常量）。 */
    initialDefinition?: AgentDefinition;
};

/** 确认后删除智能体：仅存的一个不可删；删成即退出编辑页，失败 toast。 */
async function deleteAgentConfirmed(agentId: string, navigation: StackNav, showToast: ToastContextValue['showToast']): Promise<void> {
    try {
        const service = Container.get('agentsService');
        const listed = await service.queryByParams({layer: 'global'});
        if (!listed.ok) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), listed.error), {kind: 'error'});
            return;
        }
        if (listed.value.filter(agent => agent.valid).length <= 1) {
            showToast(coreT({key: "ui.agent.min_one_agent"}));
            return;
        }
        await service.deleteByParams({layer: 'global', id: agentId});
        navigation.goBack();
    } catch (error) {
        showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), error), {kind: 'error'});
    }
}

/** 确认后以出厂定义覆盖当前智能体：按原始 wire 的显示名经 AgentDefault 重建默认定义回存，成功后重拉表单并回调 onSaved，期间置 recovering，失败 toast。 */
async function overwriteAgentWithDefault(agentId: string, deps: {loadAgent: () => Promise<void>; onSaved?: () => void | Promise<void>; setRecovering: (recovering: boolean) => void; showToast: ToastContextValue['showToast']}): Promise<void> {
    deps.setRecovering(true);
    try {
        const service = Container.get('agentsService');
        const found = await service.queryByParams({layer: 'global', id: agentId});
        if (!found.ok) {
            deps.showToast(ToastMessage.toast(coreT({key: "ui.agent.overwrite_default_failed"}), found.error), {kind: 'error'});
            return;
        }
        const agent = found.value[0];
        if (agent == null) {
            deps.showToast(ToastMessage.toast(coreT({key: "ui.agent.overwrite_default_failed"}), new Error(coreT({key: "ui.agent.not_found", params: {agent_id: agentId}}))), {kind: 'error'});
            return;
        }
        const parsed = agent.source != null ? SerializationParseText.parse(agent.source, 'yaml') : null;
        const raw = parsed != null && parsed.ok ? parsed.value : null;
        const displayName = AgentEditorFormState.agentDisplayNameFromWire(raw, agentId);
        const def = AgentDefault.build(displayName.trim() || agentId);
        const updated = await service.updateByParams({layer: 'global', id: agentId}, agent.with({definition: def}));
        if (!updated.ok) {
            deps.showToast(ToastMessage.toast(coreT({key: "ui.agent.overwrite_default_failed"}), updated.error), {kind: 'error'});
            return;
        }
        await deps.loadAgent();
        await deps.onSaved?.();
        deps.showToast(coreT({key: "ui.agent.template_overwritten"}), {kind: 'success'});
    } catch (error) {
        deps.showToast(ToastMessage.toast(coreT({key: "ui.agent.overwrite_default_failed"}), error), {kind: 'error'});
    } finally {
        deps.setRecovering(false);
    }
}

/** 确认后导入 YAML 覆盖当前智能体：成功后重拉表单并 toast，失败 toast 原因。 */
async function importAgentYamlConfirmed(agentId: string, loadAgent: () => Promise<void>, showToast: ToastContextValue['showToast']): Promise<void> {
    try {
        const imported = await Container.get('agentsService').importYaml(agentId);
        if (!imported.ok) {
            showToast(ToastMessage.toast(coreT({key: "ui.agent.import_yaml_failed"}), imported.error), {kind: 'error'});
            return;
        }
        await loadAgent();
        showToast(coreT({key: "ui.agent.yaml_imported"}), {kind: 'success'});
    } catch (error) {
        showToast(ToastMessage.toast(coreT({key: "ui.agent.import_yaml_failed"}), error), {kind: 'error'});
    }
}

export function AgentEditorForm(props: Props) {
    // nm-style: keep-local — 六键解构单行化超 80 列；拆两行会牺牲可读性
    const {onDirtyChange, onSaved, agentId, mode, readOnly = false, initialDefinition} = props;
    const {showToast} = useToast();
    const navigation = useNavigation<StackNav>();

    const {
        form,
        formRef,
        setDynamic,
        commitForm,
        commitOptimistic,
        movePersist,
        moveDynamic,
        deletePersist,
        deleteDynamic,
        addPersistTextBlock,
        addDynamicBlock,
        commitModelSelect,
        modelSelectOptions,
        modelSelectValue,
        snapshot,
        isDirty,
        loadAgent,
        loading,
        loadError,
        invalidConfig,
        displayName,
        recovering,
        setRecovering,
        currentAgentId,
        isCreateMode,
        saveCreatedAgent,
    } = useAgentEditorFormState(agentId, Container.get('agentsService'), initialDefinition, mode);

    const [saving, setSaving] = useState(false);

    useEffect(() => onDirtyChange?.(isDirty), [isDirty, onDirtyChange]);

    // 只读形态首帧即有数据（initialDefinition 直填），不走服务拉取。
    // nm-style: keep-local — React hook：多行回调 + deps 无法单行（prettier@80 必折行）
    useEffect(() => {
        if (readOnly) {
            return;
        }
        loadAgent().catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.load_failed"}), err), {kind: 'error'}));
    }, [loadAgent, showToast, readOnly]);

    // nm-style: keep-local — React hook：多行回调 + deps 无法单行（prettier@80 必折行）
    const handleDeleteBrokenAgent = useCallback(() => {
        const targetId = currentAgentId;
        if (targetId != null) {
            void AppConfirm.confirm({title: coreT({key: "ui.agent.delete_agent_title"}), message: coreT({key: "ui.agent.delete_agent_confirm_msg_named", params: {name: displayName ?? targetId}}), cancel: {label: coreT({key: "ui.common.cancel"})}, confirm: {label: coreT({key: "ui.common.delete"}), danger: true}}).then(picked => {
                if (picked !== 'confirm') {
                    return;
                }
                void deleteAgentConfirmed(targetId, navigation, showToast);
            });
        }
    }, [currentAgentId, displayName, navigation, showToast]);

    // nm-style: keep-local — React hook：多行回调 + deps 无法单行（prettier@80 必折行）
    const handleOverwriteDefault = useCallback(() => {
        const targetId = currentAgentId;
        if (targetId != null) {
            void AppConfirm.confirm({title: coreT({key: "ui.agent.template_overwrite_title"}), message: coreT({key: "ui.agent.template_overwrite_msg"}), cancel: {label: coreT({key: "ui.common.cancel"})}, confirm: {label: coreT({key: "ui.agent.template_overwrite_confirm"})}}).then(picked => {
                if (picked !== 'confirm') {
                    return;
                }
                void overwriteAgentWithDefault(targetId, {loadAgent, onSaved, setRecovering, showToast});
            });
        }
    }, [currentAgentId, loadAgent, onSaved, setRecovering, showToast]);

    /** 按钮类提交的失败出口：乐观回滚由 commitOptimistic 兜住，这里补一条失败 toast。 */
    const withToast = useCallback(<T,>(promise: Promise<Result<T, Error>>): Promise<Result<T, Error>> => promise.then(result => {
        if (!result.ok) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.set_failed"}), result.error), {kind: 'error'});
        }
        return result;
    }), [showToast]);

    /**
     * 行组件字段接线：编辑态走 commit 模式（值并入当拍表单整份提交）；新建态走
     * draft 模式（只改本地表单，点保存才落盘）。
     */
    const fieldPref = <K extends keyof AgentEditorFormState>(key: K): Preference<AgentEditorFormState[K]> => {
        if (isCreateMode) {
            return {mode: 'draft', value: form[key], onChange: next => { void commitForm({...formRef.current, [key]: next} as AgentEditorFormState); }};
        }
        return {mode: 'commit', value: form[key], onCommit: next => commitForm({...formRef.current, [key]: next} as AgentEditorFormState)};
    };

    /** 块内行（持久化区名称/角色/内容）的提交接线：按下标改块后整份提交。 */
    const commitPersistRow = useCallback((index: number, field: 'name' | 'role' | 'content', value: string): Promise<Result<void, Error>> => commitForm({...formRef.current, persist: AgentEditorState.mapPersistTextBlocks(formRef.current.persist, (b, i) => (i === index ? {...b, [field]: value} : b))}), [commitForm]);
    /** 动态区名称/角色行的提交接线。 */
    const commitDynamicRow = useCallback((index: number, field: 'name' | 'role', value: string): Promise<Result<void, Error>> => commitForm({...formRef.current, dynamic: formRef.current.dynamic.map((b, i) => (i === index ? {...b, [field]: value} : b))}), [commitForm]);

    /**
     * 动态区内容的提交收口：内联键入是连续键入流，去抖 800ms 自动提交整份配置
     * （卸载后计时器仍会补一次提交，toast 走根级 ToastHost 不受影响）。
     */
    const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const scheduleContentCommit = useCallback(() => {
        if (flushTimer.current != null) {
            clearTimeout(flushTimer.current);
        }
        flushTimer.current = setTimeout(() => {
            flushTimer.current = null;
            void commitForm(formRef.current).then(result => {
                if (!result.ok) {
                    showToast(ToastMessage.toast(coreT({key: "ui.common.set_failed"}), result.error), {kind: 'error'});
                }
            });
        }, 800);
    }, [commitForm, showToast]);

    /** 全屏编辑退出回填后的立即提交（回填已并入 formRef，这里收口落库；失败 toast 原因）。 */
    const commitContentNow = useCallback(() => {
        void commitForm(formRef.current).then(result => {
            if (!result.ok) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.set_failed"}), result.error), {kind: 'error'});
            }
        });
    }, [commitForm, showToast]);

    /** 工具勾选（白/黑名单清单行）：乐观并入，失败回滚 + toast。 */
    const commitToolsSelected = useCallback((next: string[]) => {
        withToast(commitOptimistic(prev => ({...prev, toolsSelected: next}))).catch(() => undefined);
    }, [commitOptimistic, withToast]);

    /** 工作区开关的提交接线：开关自带默认文案兜底（withWorkplaceToggle）。 */
    const commitWorkplaceToggle = useCallback((next: boolean): Promise<Result<void, Error>> => {
        const wp = AgentEditorState.withWorkplaceToggle(next, formRef.current.workplaceAssistantText);
        return commitForm({...formRef.current, workplaceEnabled: wp.workplaceEnabled, workplaceAssistantText: wp.workplaceAssistantText});
    }, [commitForm]);

    // nm-style: keep-local — YAML 导入/导出是已落盘条目的附属能力，多行回调 + deps 无法单行
    const handleExportYaml = useCallback(async () => {
        const targetId = currentAgentId;
        if (targetId != null) {
            const exported = await Container.get('agentsService').exportYaml(targetId);
            if (!exported.ok) {
                showToast(ToastMessage.toast(coreT({key: "ui.agent.export_yaml_failed"}), exported.error), {kind: 'error'});
                return;
            }
            if (exported.value === 'saved') {
                showToast(coreT({key: "ui.agent.yaml_exported"}), {kind: 'success'});
            }
        }
    }, [currentAgentId, showToast]);

    // nm-style: keep-local — React hook：多行回调 + deps 无法单行（prettier@80 必折行）
    const handleImportYaml = useCallback(() => {
        const targetId = currentAgentId;
        if (targetId != null) {
            void AppConfirm.confirm({title: coreT({key: "ui.agent.import_yaml"}), message: coreT({key: "ui.agent.yaml_import_confirm"}), cancel: {label: coreT({key: "ui.common.cancel"})}, confirm: {label: coreT({key: "ui.common.import"})}}).then(picked => {
                if (picked !== 'confirm') {
                    return;
                }
                void importAgentYamlConfirmed(targetId, loadAgent, showToast);
            });
        }
    }, [currentAgentId, loadAgent, showToast]);

    // 全屏编辑入口：回调先写进模块级存取再 push（路由参数必须可序列化，
    // 不再放函数）；PromptEditor 退出即回填，onSaved 把文本并入表单并调度提交。
    // nm-style: keep-local — React hook：多行回调 + deps 无法单行（prettier@80 必折行）
    const openPromptEditor = useCallback(
        (title: string, text: string, onSaved: (text: string) => void) => {
            promptEditorOnSavedSlot.set(onSaved);
            navigation.push('PromptEditor', {title, initialText: text});
        },
        [navigation],
    );

    /** 新建态保存：校验当前表单 → insert 落盘；失败 toast，成功后 hook 切回普通编辑态。 */
    const handleSaveCreatedAgent = useCallback(async () => {
        setSaving(true);
        try {
            const saved = await saveCreatedAgent();
            if (!saved.ok) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.save_failed"}), saved.error), {kind: 'error'});
                return;
            }
            await onSaved?.();
        } finally {
            setSaving(false);
        }
    }, [onSaved, saveCreatedAgent, showToast]);

    if (loading) {
        return (
            <SettingsPage testID="agent-editor">
                <ListStateView kind="loading" message={coreT({key: "ui.common.loading"})} />
            </SettingsPage>
        );
    }

    if (loadError != null || invalidConfig != null) {
        // 失效面板文案 descriptor 经服务成员原样包（红线 R8），此处宿主自译。
        const labels = AGENT_CONFIG_LABELS;
        const title = invalidConfig != null ? coreT(labels.invalidTitle) : coreT({key: "ui.common.load_failed"});
        let reason = loadError ?? '';
        if (invalidConfig != null) {
            reason = coreT(labels.invalidReason(invalidConfig.code));
        }
        const detail = invalidConfig?.message ?? '';
        return (
            <SettingsPage testID="agent-editor">
                <AgentEditorInvalidCard title={title} reason={reason} detail={detail} recovering={recovering} backLabel={coreT(labels.agentBack)} overwriteLabel={coreT(labels.agentOverwriteDefault)} deleteLabel={coreT(labels.agentDelete)} onBack={() => navigation.goBack()} onOverwriteDefault={invalidConfig != null ? handleOverwriteDefault : undefined} onDelete={handleDeleteBrokenAgent} />
            </SettingsPage>
        );
    }

    let modelPref: Preference<string>;
    if (isCreateMode) {
        modelPref = {mode: 'draft', value: modelSelectValue, onChange: next => { void commitModelSelect(next); }};
    } else {
        modelPref = {mode: 'commit', value: modelSelectValue, onCommit: commitModelSelect};
    }

    return (
        <SettingsPage testID="agent-editor" footer={isCreateMode ? <SettingsFooter testID="agent-editor-save" label={coreT({key: "ui.common.save"})} loading={saving} onPress={() => { void handleSaveCreatedAgent(); }} /> : undefined}>
            {/* 只读横幅（内置 general）与未保存标记同一位置，样式同构。 */}
            {readOnly ? (
                <SettingsCard testID="agent-editor-readonly">
                    <Text style={styles.banner}>{coreT({key: "ui.agent.builtin_note_mobile"})}</Text>
                </SettingsCard>
            ) : null}
            <AgentEditorBasicSection namePref={fieldPref('name')} modePref={fieldPref('mode')} descriptionPref={fieldPref('description')} onImportYaml={() => handleImportYaml()} onExportYaml={() => { handleExportYaml().catch(() => undefined); }} readOnly={readOnly} showYamlActions={!isCreateMode} />
            {/* 模型下拉的显示值走 modelSelectValue（unresolved 哨兵），提交走 commitModelSelect。 */}
            <AgentEditorModelSection modelPref={modelPref} options={modelSelectOptions} readOnly={readOnly} />
            <PreferenceGroup title={coreT({key: "ui.agent.runtime_section"})}>
                <PreferenceTextRow testID="agent-editor-max-steps" accessibilityLabel={PROMPT_REGION_LABELS.maxStepsLabel} icon="zap" title={PROMPT_REGION_LABELS.maxStepsLabel} keyboardType="number-pad" preference={fieldPref('maxSteps')} disabled={readOnly} />
            </PreferenceGroup>
            <AgentEditorToolsSection toolsModePref={fieldPref('toolsMode')} toolsSelected={form.toolsSelected} onToolsSelectedChange={commitToolsSelected} readOnly={readOnly} />
            <PromptLayoutSection form={form} fieldPref={fieldPref} onWorkplaceToggle={commitWorkplaceToggle} setDynamic={setDynamic} scheduleContentCommit={scheduleContentCommit} commitContentNow={commitContentNow} commitPersistRow={commitPersistRow} commitDynamicRow={commitDynamicRow} onMovePersist={(index, dir) => { withToast(movePersist(index, dir)).catch(() => undefined); }} onDeletePersist={index => { withToast(deletePersist(index)).catch(() => undefined); }} onAddPersistTextBlock={() => { withToast(addPersistTextBlock()).catch(() => undefined); }} onMoveDynamic={(index, dir) => { withToast(moveDynamic(index, dir)).catch(() => undefined); }} onDeleteDynamic={index => { withToast(deleteDynamic(index)).catch(() => undefined); }} onAddDynamicBlock={() => { withToast(addDynamicBlock()).catch(() => undefined); }} openPromptEditor={openPromptEditor} readOnly={readOnly} draftMode={isCreateMode} />
        </SettingsPage>
    );
}
