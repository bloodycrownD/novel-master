/**
 * 「提示词布局」区（comp-rest/C-3 自 AgentEditorForm 拆出）：
 * 系统区 / 技能索引区 / 常驻工作区 / 持久化区 / 会话区 / 动态区。
 * 区域开关与各区长文本都是布局分组里的草稿行（长文本在只读文本区全文展示，点行弹多行编辑弹窗）；
 * 持久化与动态两区的区块列表各出一张卡片，委托给 PersistBlocksCard / DynamicBlocksCard。
 */
import React from 'react';
import {DEFAULT_SKILLS_INDEX_PREFIX} from '@novel-master/core/prompt';
import {AgentEditorState, PROMPT_REGION_LABELS, WORKPLACE_ASSISTANT_TEXT_LABEL, WORKPLACE_BLOCK_LABEL} from '@/lib/logic/agents/agent-editor-state';
import {coreT} from '@/i18n/core';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceLongTextBoxRow} from '@/ui/preference-row/PreferenceLongTextBoxRow';
import {PreferenceSwitchRow} from '@/ui/preference-row/PreferenceSwitchRow';
import {PersistBlocksCard} from './PersistBlocksCard';
import {DynamicBlocksCard} from './DynamicBlocksCard';
import type {AgentEditorFormPatch, AgentEditorFormState} from '@/lib/hooks/agents/useAgentEditorFormState';

type Props = {
    form: AgentEditorFormState;
    patch: (partial: AgentEditorFormPatch) => void;
    setPersist: (apply: (prev: AgentEditorFormState['persist']) => AgentEditorFormState['persist']) => void;
    setDynamic: (apply: (prev: AgentEditorFormState['dynamic']) => AgentEditorFormState['dynamic']) => void;
    onMovePersist: (index: number, dir: -1 | 1) => void;
    onDeletePersist: (index: number) => void;
    onAddPersistTextBlock: () => void;
    onMoveDynamic: (index: number, dir: -1 | 1) => void;
    onDeleteDynamic: (index: number) => void;
    onAddDynamicBlock: () => void;
    openPromptEditor: (title: string, text: string, onSaved: (text: string) => void) => void;
    /** 只读态（内置智能体详情）：全部区域开关、输入与块操作禁用灰显。 */
    readOnly?: boolean;
};

export function PromptLayoutSection({form, patch, setPersist, setDynamic, onMovePersist, onDeletePersist, onAddPersistTextBlock, onMoveDynamic, onDeleteDynamic, onAddDynamicBlock, openPromptEditor, readOnly = false}: Props) {
    return (
        <>
            <PreferenceGroup title={PROMPT_REGION_LABELS.layoutTitle}>
                <PreferenceSwitchRow testID="agent-editor-system-enabled" accessibilityLabel={PROMPT_REGION_LABELS.systemBlocks} icon="layers" title={PROMPT_REGION_LABELS.systemBlocks} preference={{mode: 'draft', value: form.systemEnabled, onChange: value => patch({systemEnabled: value})}} disabled={readOnly} />
                {form.systemEnabled ? (
                    <PreferenceLongTextBoxRow testID="agent-editor-system-content" accessibilityLabel={PROMPT_REGION_LABELS.systemContent} title={PROMPT_REGION_LABELS.systemContent} placeholder={PROMPT_REGION_LABELS.systemPlaceholderShort} preference={{mode: 'draft', value: form.systemContent, onChange: value => patch({systemContent: value})}} disabled={readOnly} />
                ) : null}
                <PreferenceSwitchRow testID="agent-editor-skills-enabled" accessibilityLabel={PROMPT_REGION_LABELS.skillsBlocks} icon="sparkles" title={PROMPT_REGION_LABELS.skillsBlocks} preference={{mode: 'draft', value: form.skillsEnabled, onChange: value => patch({skillsEnabled: value})}} disabled={readOnly} />
                {form.skillsEnabled ? (
                    <PreferenceLongTextBoxRow testID="agent-editor-skills-prefix" accessibilityLabel={coreT({key: "ui.agent.skills_prefix_label"})} title={coreT({key: "ui.agent.skills_prefix_label"})} placeholder={DEFAULT_SKILLS_INDEX_PREFIX} preference={{mode: 'draft', value: form.skillsPrefixText, onChange: value => patch({skillsPrefixText: value})}} disabled={readOnly} />
                ) : null}
                <PreferenceSwitchRow testID="agent-editor-workplace-enabled" accessibilityLabel={WORKPLACE_BLOCK_LABEL} icon="chat" title={WORKPLACE_BLOCK_LABEL} preference={{mode: 'draft', value: form.workplaceEnabled, onChange: next => { const wp = AgentEditorState.withWorkplaceToggle(next, form.workplaceAssistantText); patch({workplaceEnabled: wp.workplaceEnabled, workplaceAssistantText: wp.workplaceAssistantText}); }}} disabled={readOnly} />
                {form.workplaceEnabled ? (
                    <PreferenceLongTextBoxRow testID="agent-editor-workplace-text" accessibilityLabel={WORKPLACE_ASSISTANT_TEXT_LABEL} title={WORKPLACE_ASSISTANT_TEXT_LABEL} placeholder={WORKPLACE_ASSISTANT_TEXT_LABEL} preference={{mode: 'draft', value: form.workplaceAssistantText, onChange: value => patch({workplaceAssistantText: value})}} disabled={readOnly} />
                ) : null}
                <PreferenceSwitchRow testID="agent-editor-persist-enabled" accessibilityLabel={PROMPT_REGION_LABELS.persistBlocks} icon="doc" title={PROMPT_REGION_LABELS.persistBlocks} preference={{mode: 'draft', value: form.persistEnabled, onChange: value => patch({persistEnabled: value})}} disabled={readOnly} />
                <PreferenceSwitchRow testID="agent-editor-custom-attach-enabled" accessibilityLabel={PROMPT_REGION_LABELS.chatBlocks} icon="link" title={PROMPT_REGION_LABELS.chatBlocks} preference={{mode: 'draft', value: form.customAttachEnabled, onChange: value => patch({customAttachEnabled: value})}} disabled={readOnly} />
                {form.customAttachEnabled ? (
                    <PreferenceLongTextBoxRow testID="agent-editor-custom-attach-text" accessibilityLabel={coreT({key: "ui.agent.attach_text_label_mobile"})} title={coreT({key: "ui.agent.attach_text_label_mobile"})} placeholder={coreT({key: "ui.agent.attach_macro_hint"})} preference={{mode: 'draft', value: form.customAttachText, onChange: value => patch({customAttachText: value})}} disabled={readOnly} />
                ) : null}
                <PreferenceSwitchRow testID="agent-editor-dynamic-enabled" accessibilityLabel={PROMPT_REGION_LABELS.dynamicBlocks} icon="branch" title={PROMPT_REGION_LABELS.dynamicBlocks} preference={{mode: 'draft', value: form.dynamicEnabled, onChange: value => patch({dynamicEnabled: value})}} disabled={readOnly} />
            </PreferenceGroup>
            {form.persistEnabled ? (
                <PersistBlocksCard label={PROMPT_REGION_LABELS.persistBlocks} persist={form.persist} setPersist={setPersist} onAdd={onAddPersistTextBlock} onMove={onMovePersist} onDelete={onDeletePersist} readOnly={readOnly} />
            ) : null}
            {form.dynamicEnabled ? (
                <DynamicBlocksCard label={PROMPT_REGION_LABELS.dynamicBlocks} dynamic={form.dynamic} setDynamic={setDynamic} onAdd={onAddDynamicBlock} onMove={onMoveDynamic} onDelete={onDeleteDynamic} openPromptEditor={openPromptEditor} readOnly={readOnly} />
            ) : null}
        </>
    );
}
