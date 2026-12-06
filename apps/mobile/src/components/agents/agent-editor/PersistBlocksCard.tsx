/**
 * 「持久化区」卡（comp-rest/C-3 自 AgentEditorForm 拆出）：
 * 区头「添加」入口 + text 块列表（名称/角色/内容）与空态提示。只在区域开启时渲染；
 * 块内容是长文本行，点行弹多行编辑弹窗。块内行 commit 模式（确认即提交整份配置，
 * 2026-12-04 改「改了就存」），块按钮乐观提交、失败回滚 + toast（接线由父级包好）。
 */
import React from 'react';
import {Text, View} from 'react-native';
import type {PersistPromptBlock, PersistTextPromptBlock} from '@novel-master/core/prompt';
import {Result} from '@novel-master/core/errors';
import {AgentEditorState, PROMPT_REGION_LABELS, ROLE_OPTIONS} from '@/lib/logic/agents/agent-editor-state';
import {coreT} from '@/i18n/core';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceLongTextBoxRow} from '@/ui/preference-row/PreferenceLongTextBoxRow';
import {PreferencePickerRow} from '@/ui/preference-row/PreferencePickerRow';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';
import {SettingsCard} from '@/ui/preference-row/SettingsCard';
import {useTheme} from '@/ui/theme/ThemeContext';
import {PromptBlockActions} from './PromptBlockActions';
import {PromptSectionHead} from './PromptSectionHead';
import {styles} from './agent-editor-form.styles';

type Props = {
    label: string;
    persist: PersistPromptBlock[];
    /** 块内行的提交接线（父级按下标改块后整份提交）。 */
    commitRow: (index: number, field: 'name' | 'role' | 'content', value: string) => Promise<Result<void, Error>>;
    onAdd: () => void;
    onMove: (index: number, dir: -1 | 1) => void;
    onDelete: (index: number) => void;
    /** 只读态（内置智能体详情）：添加/块操作/输入全禁用灰显。 */
    readOnly?: boolean;
};

export function PersistBlocksCard({label, persist, commitRow, onAdd, onMove, onDelete, readOnly = false}: Props) {
    const {tokens} = useTheme();
    const textBlocks = persist.filter((b): b is PersistTextPromptBlock => b.type === 'text');

    return (
        <SettingsCard>
            <PromptSectionHead label={label} onAdd={onAdd} disabled={readOnly} />
            {textBlocks.length === 0 ? <Text style={[styles.emptyHint, {color: tokens.textSecondary, borderColor: tokens.borderLight}]}>{PROMPT_REGION_LABELS.emptyPersistHint}</Text> : null}
            <View style={styles.blockList}>
                {textBlocks.map((block, index) => (
                    <View key={`persist-block-${index}`} style={[styles.blockCard, {backgroundColor: tokens.surface, borderColor: tokens.border, borderLeftColor: tokens.primary}]}>
                        <View style={styles.blockHeader}>
                            <Text style={[styles.blockName, {color: tokens.text}]} numberOfLines={1}>{block.name}</Text>
                            <PromptBlockActions index={index} total={textBlocks.length} onMove={onMove} onDelete={onDelete} disabled={readOnly} />
                        </View>
                        <PreferenceGroup>
                            <PreferenceTextRow testID={`agent-editor-persist-name-${index}`} accessibilityLabel={coreT({key: "ui.common.name"})} title={coreT({key: "ui.common.name"})} preference={{mode: 'commit', value: block.name, onCommit: next => commitRow(index, 'name', next)}} disabled={readOnly} />
                            <PreferencePickerRow testID={`agent-editor-persist-role-${index}`} accessibilityLabel={coreT({key: "ui.common.role"})} title={coreT({key: "ui.common.role"})} items={ROLE_OPTIONS} sheetTitle={coreT({key: "ui.agent.block_role_picker_title"})} preference={{mode: 'commit', value: block.role, onCommit: next => commitRow(index, 'role', next)}} disabled={readOnly} />
                        </PreferenceGroup>
                        <View style={styles.blockContent}>
                            <PreferenceLongTextBoxRow testID={`agent-editor-persist-content-${index}`} accessibilityLabel={coreT({key: "ui.common.content"})} title={coreT({key: "ui.common.content"})} placeholder={coreT({key: "ui.agent.attach_macro_hint"})} preference={{mode: 'commit', value: block.content, onCommit: next => commitRow(index, 'content', next)}} disabled={readOnly} />
                        </View>
                    </View>
                ))}
            </View>
        </SettingsCard>
    );
}
