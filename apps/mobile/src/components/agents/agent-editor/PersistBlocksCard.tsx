/**
 * 「持久化区」卡（comp-rest/C-3 自 AgentEditorForm 拆出）：
 * 区头「添加」入口 + text 块列表（名称/角色/内容）与空态提示。只在区域开启时渲染；
 * 块内容是长文本行，点行弹多行编辑弹窗。编辑态块内行 commit 模式（确认即提交整份
 * 配置，已改「改了就存」），新建草稿态只改本地表单；块按钮乐观提交、失败回滚 +
 * toast（接线由父级包好）。
 */
import React from 'react';
import {Text, View} from 'react-native';
import type { PersistTextPromptBlock, EditorPersistPromptBlock } from "@novel-master/core/model/prompt";
import {Result} from '@novel-master/core/common';
import {AgentEditorState, PROMPT_REGION_LABELS, ROLE_OPTIONS} from '@/lib/logic/agents/agent-editor-state';
import {coreT} from '@/lib/utils/i18n/core';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceLongTextBoxRow} from '@/ui/preference-row/PreferenceLongTextBoxRow';
import {PreferencePickerRow} from '@/ui/preference-row/PreferencePickerRow';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';
import type {Preference} from '@/lib/logic/preference/preference-value';
import {SettingsCard} from '@/ui/preference-row/SettingsCard';
import {styles} from '@/styles/components/agents/agent-editor/agent-editor-form.styles';
import {PromptBlockActions} from './PromptBlockActions';
import {PromptSectionHead} from './PromptSectionHead';

type Props = {
    label: string;
    persist: EditorPersistPromptBlock[];
    /** 块内行的提交接线（父级按下标改块后整份提交）。 */
    commitRow: (index: number, field: 'name' | 'role' | 'content', value: string) => Promise<Result<void, Error>>;
    onAdd: () => void;
    onMove: (index: number, dir: -1 | 1) => void;
    onDelete: (index: number) => void;
    /** 只读态（内置智能体详情）：添加/块操作/输入全禁用灰显。 */
    readOnly?: boolean;
    /** 新建草稿态：块内行只改本地表单。 */
    draftMode?: boolean;
};

export function PersistBlocksCard({label, persist, commitRow, onAdd, onMove, onDelete, readOnly = false, draftMode = false}: Props) {
    const textBlocks = persist.filter((b): b is PersistTextPromptBlock => b.type === 'text');
    const rowPref = <T extends string>(value: T, commit: (next: T) => Promise<Result<void, Error>>): Preference<T> => {
        const draftPref: Preference<T> = {mode: 'draft', value, onChange: next => { void commit(next); }};
        const commitPref: Preference<T> = {mode: 'commit', value, onCommit: commit};
        return draftMode ? draftPref : commitPref;
    };

    return (
        <SettingsCard>
            <PromptSectionHead label={label} onAdd={onAdd} disabled={readOnly} />
            {textBlocks.length === 0 ? <Text style={styles.emptyHint}>{PROMPT_REGION_LABELS.emptyPersistHint}</Text> : null}
            <View style={styles.blockList}>
                {textBlocks.map((block, index) => (
                    <View key={`persist-block-${index}`} style={styles.blockCard}>
                        <View style={styles.blockHeader}>
                            <Text style={styles.blockName} numberOfLines={1}>{block.name}</Text>
                            <PromptBlockActions index={index} total={textBlocks.length} onMove={onMove} onDelete={onDelete} disabled={readOnly} />
                        </View>
                        <PreferenceGroup>
                            <PreferenceTextRow testID={`agent-editor-persist-name-${index}`} accessibilityLabel={coreT({key: "ui.common.name"})} title={coreT({key: "ui.common.name"})} preference={rowPref(block.name, next => commitRow(index, 'name', next))} disabled={readOnly} />
                            <PreferencePickerRow testID={`agent-editor-persist-role-${index}`} accessibilityLabel={coreT({key: "ui.common.role"})} title={coreT({key: "ui.common.role"})} items={ROLE_OPTIONS} sheetTitle={coreT({key: "ui.agent.block_role_picker_title"})} preference={rowPref(block.role, next => commitRow(index, 'role', next))} disabled={readOnly} />
                        </PreferenceGroup>
                        <View style={styles.blockContent}>
                            <PreferenceLongTextBoxRow testID={`agent-editor-persist-content-${index}`} accessibilityLabel={coreT({key: "ui.common.content"})} title={coreT({key: "ui.common.content"})} placeholder={coreT({key: "ui.agent.attach_macro_hint"})} preference={rowPref(block.content, next => commitRow(index, 'content', next))} disabled={readOnly} />
                        </View>
                    </View>
                ))}
            </View>
        </SettingsCard>
    );
}
