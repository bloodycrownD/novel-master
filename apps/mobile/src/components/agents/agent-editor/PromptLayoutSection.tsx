/**
 * 「提示词布局」区（comp-rest/C-3 自 AgentEditorForm 拆出）：
 * 系统区 / 常驻工作区 / 持久化区 / 会话区 / 动态区（技能清单随 skill 工具出现，没有配置项）。
 * 常驻与动态两区的开关只管卡片显隐和「保存时写不写这一区的块」——布局上没有区域开关，有块就拼。
 * 编辑态区域开关与各区长文本都是布局分组里的 commit 行（弹窗确认即落库，
 * 已改「改了就存」）；新建草稿态只改本地表单、点保存才落盘。偏好对象由父级经
 * fieldPref 接线，工作区开关走 onWorkplaceToggle；持久化与动态两区的区块列表
 * 各出一张卡片，委托给 PersistBlocksCard / DynamicBlocksCard（块操作乐观提交，
 * 失败回滚 + toast）。
 */
import React from 'react';
import {Result} from '@novel-master/core/common';
import {AgentEditorState, PROMPT_REGION_LABELS, WORKPLACE_BLOCK_LABEL} from '@/lib/logic/agents/agent-editor-state';
import {coreT} from '@/lib/utils/i18n/core';
import type {Preference} from '@/lib/logic/preference/preference-value';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceLongTextBoxRow} from '@/ui/preference-row/PreferenceLongTextBoxRow';
import {PreferenceSwitchRow} from '@/ui/preference-row/PreferenceSwitchRow';
import {PersistBlocksCard} from './PersistBlocksCard';
import {DynamicBlocksCard} from './DynamicBlocksCard';
import type {AgentEditorFormState} from '@/lib/hooks/agents/useAgentEditorFormState';

type Props = {
    form: AgentEditorFormState;
    /** 字段偏好接线工厂（编辑态 commit / 新建态 draft），父级持有 formRef 真源。 */
    fieldPref: <K extends keyof AgentEditorFormState>(key: K) => Preference<AgentEditorFormState[K]>;
    /** 工作区开关的提交接线（独立回调，父级包好失败 toast）。 */
    onWorkplaceToggle: (next: boolean) => Promise<Result<void, Error>>;
    /** 动态区内容的乐观写入（内联键入流与全屏回填共用）。 */
    setDynamic: (apply: (prev: AgentEditorFormState['dynamic']) => AgentEditorFormState['dynamic']) => void;
    /** 内联键入后的去抖提交调度（父级持有计时器）。 */
    scheduleContentCommit: () => void;
    /** 全屏编辑退出回填后的立即提交。 */
    commitContentNow: () => void;
    /** 块内行（名称/角色/内容）与块按钮的提交接线（父级包好失败 toast）。 */
    commitPersistRow: (index: number, field: 'name' | 'role' | 'content', value: string) => Promise<Result<void, Error>>;
    commitDynamicRow: (index: number, field: 'name' | 'role', value: string) => Promise<Result<void, Error>>;
    onMovePersist: (index: number, dir: -1 | 1) => void;
    onDeletePersist: (index: number) => void;
    onAddPersistTextBlock: () => void;
    onMoveDynamic: (index: number, dir: -1 | 1) => void;
    onDeleteDynamic: (index: number) => void;
    onAddDynamicBlock: () => void;
    openPromptEditor: (title: string, text: string, onSaved: (text: string) => void) => void;
    /** 只读态（内置智能体详情）：全部区域开关、输入与块操作禁用灰显。 */
    readOnly?: boolean;
    /** 新建草稿态：块内行与工作区开关只改本地表单，不弹「已保存」。 */
    draftMode?: boolean;
};

export function PromptLayoutSection({form, fieldPref, onWorkplaceToggle, setDynamic, scheduleContentCommit, commitContentNow, commitPersistRow, commitDynamicRow, onMovePersist, onDeletePersist, onAddPersistTextBlock, onMoveDynamic, onDeleteDynamic, onAddDynamicBlock, openPromptEditor, readOnly = false, draftMode = false}: Props) {
    let workplacePref: Preference<boolean>;
    if (draftMode) {
        workplacePref = {mode: 'draft', value: form.workplaceEnabled, onChange: next => { void onWorkplaceToggle(next); }};
    } else {
        workplacePref = {mode: 'commit', value: form.workplaceEnabled, onCommit: onWorkplaceToggle};
    }
    return (
        <>
            <PreferenceGroup title={PROMPT_REGION_LABELS.layoutTitle}>
                <PreferenceSwitchRow testID="agent-editor-system-enabled" accessibilityLabel={PROMPT_REGION_LABELS.systemBlocks} icon="layers" title={PROMPT_REGION_LABELS.systemBlocks} preference={fieldPref('systemEnabled')} disabled={readOnly} />
                {form.systemEnabled ? (
                    <PreferenceLongTextBoxRow testID="agent-editor-system-content" accessibilityLabel={PROMPT_REGION_LABELS.systemContent} title={PROMPT_REGION_LABELS.systemContent} placeholder={PROMPT_REGION_LABELS.systemPlaceholderShort} preference={fieldPref('systemContent')} disabled={readOnly} />
                ) : null}
                <PreferenceSwitchRow testID="agent-editor-workplace-enabled" accessibilityLabel={WORKPLACE_BLOCK_LABEL} icon="chat" title={WORKPLACE_BLOCK_LABEL} preference={workplacePref} disabled={readOnly} />
                <PreferenceSwitchRow testID="agent-editor-persist-enabled" accessibilityLabel={PROMPT_REGION_LABELS.persistBlocks} icon="doc" title={PROMPT_REGION_LABELS.persistBlocks} preference={fieldPref('persistEnabled')} disabled={readOnly} />
                <PreferenceSwitchRow testID="agent-editor-custom-attach-enabled" accessibilityLabel={PROMPT_REGION_LABELS.chatBlocks} icon="link" title={PROMPT_REGION_LABELS.chatBlocks} preference={fieldPref('customAttachEnabled')} disabled={readOnly} />
                {form.customAttachEnabled ? (
                    <PreferenceLongTextBoxRow testID="agent-editor-custom-attach-text" accessibilityLabel={coreT({key: "ui.agent.attach_text_label_mobile"})} title={coreT({key: "ui.agent.attach_text_label_mobile"})} placeholder={coreT({key: "ui.agent.attach_macro_hint"})} preference={fieldPref('customAttachText')} disabled={readOnly} />
                ) : null}
                <PreferenceSwitchRow testID="agent-editor-dynamic-enabled" accessibilityLabel={PROMPT_REGION_LABELS.dynamicBlocks} icon="branch" title={PROMPT_REGION_LABELS.dynamicBlocks} preference={fieldPref('dynamicEnabled')} disabled={readOnly} />
            </PreferenceGroup>
            {form.persistEnabled ? (
                <PersistBlocksCard label={PROMPT_REGION_LABELS.persistBlocks} persist={form.persist} commitRow={commitPersistRow} onAdd={onAddPersistTextBlock} onMove={onMovePersist} onDelete={onDeletePersist} readOnly={readOnly} draftMode={draftMode} />
            ) : null}
            {form.dynamicEnabled ? (
                <DynamicBlocksCard label={PROMPT_REGION_LABELS.dynamicBlocks} dynamic={form.dynamic} setDynamic={setDynamic} scheduleContentCommit={scheduleContentCommit} commitContentNow={commitContentNow} commitRow={commitDynamicRow} onAdd={onAddDynamicBlock} onMove={onMoveDynamic} onDelete={onDeleteDynamic} openPromptEditor={openPromptEditor} readOnly={readOnly} draftMode={draftMode} />
            ) : null}
        </>
    );
}
