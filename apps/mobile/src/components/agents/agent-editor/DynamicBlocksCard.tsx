/**
 * 「动态区」卡（comp-rest/C-3 自 AgentEditorForm 拆出）：
 * 区头「添加」入口、块列表（名称/角色/宏内容）与空态提示。只在区域开启时渲染。
 * 名称/角色行 commit 模式（确认即提交）；内容是宏链内联输入（连续键入流，乐观
 * 写入 + 父级去抖提交）与全屏编辑（退出即回填，回填后同样调度提交）双通道，
 * 2026-12-04 去「保存」按钮改「改了就存」。
 */
import React from 'react';
import {Text, View} from 'react-native';
import type {DynamicPromptBlock} from '@novel-master/core/prompt';
import {Result} from '@novel-master/core/errors';
import {PROMPT_REGION_LABELS, ROLE_OPTIONS} from '@/lib/logic/agents/agent-editor-state';
import {coreT} from '@/i18n/core';
import {ExpandablePromptInput} from '../ExpandablePromptInput';
import {PromptMacroTextInput} from '../PromptMacroTextInput';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferencePickerRow} from '@/ui/preference-row/PreferencePickerRow';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';
import {SettingsCard} from '@/ui/preference-row/SettingsCard';
import {useTheme} from '@/ui/theme/ThemeContext';
import {PromptBlockActions} from './PromptBlockActions';
import {PromptSectionHead} from './PromptSectionHead';
import {styles} from './agent-editor-form.styles';

type Props = {
    label: string;
    dynamic: DynamicPromptBlock[];
    /** 内容键入流的乐观写入（受控输入 immediate 回写）。 */
    setDynamic: (apply: (prev: DynamicPromptBlock[]) => DynamicPromptBlock[]) => void;
    /** 键入后的去抖提交调度（父级持有计时器与 toast）。 */
    scheduleContentCommit: () => void;
    /** 全屏编辑退出回填后的立即提交（回填已并入表单，这里收口落库）。 */
    commitContentNow: () => void;
    /** 名称/角色行的提交接线（父级按下标改块后整份提交）。 */
    commitRow: (index: number, field: 'name' | 'role', value: string) => Promise<Result<void, Error>>;
    onAdd: () => void;
    onMove: (index: number, dir: -1 | 1) => void;
    onDelete: (index: number) => void;
    openPromptEditor: (title: string, text: string, onSaved: (text: string) => void) => void;
    /** 只读态（内置智能体详情）：添加/块操作/输入全禁用灰显。 */
    readOnly?: boolean;
};

export function DynamicBlocksCard({label, dynamic, setDynamic, scheduleContentCommit, commitContentNow, commitRow, onAdd, onMove, onDelete, openPromptEditor, readOnly = false}: Props) {
    const {tokens} = useTheme();

    return (
        <SettingsCard>
            <PromptSectionHead label={label} onAdd={onAdd} disabled={readOnly} />
            {dynamic.length === 0 ? <Text style={[styles.emptyHint, {color: tokens.textSecondary, borderColor: tokens.borderLight}]}>{PROMPT_REGION_LABELS.emptyDynamicHint}</Text> : null}
            <View style={styles.blockList}>
                {dynamic.map((block, index) => (
                    <View key={`dynamic-block-${index}`} style={[styles.blockCard, {backgroundColor: tokens.surface, borderColor: tokens.border, borderLeftColor: tokens.primary}]}>
                        <View style={styles.blockHeader}>
                            <Text style={[styles.blockName, {color: tokens.text}]} numberOfLines={1}>{block.name}</Text>
                            <PromptBlockActions index={index} total={dynamic.length} onMove={onMove} onDelete={onDelete} disabled={readOnly} />
                        </View>
                        <PreferenceGroup>
                            <PreferenceTextRow testID={`agent-editor-dynamic-name-${index}`} accessibilityLabel={coreT({key: "ui.common.name"})} title={coreT({key: "ui.common.name"})} preference={{mode: 'commit', value: block.name, onCommit: next => commitRow(index, 'name', next)}} disabled={readOnly} />
                            <PreferencePickerRow testID={`agent-editor-dynamic-role-${index}`} accessibilityLabel={coreT({key: "ui.common.role"})} title={coreT({key: "ui.common.role"})} items={ROLE_OPTIONS} sheetTitle={coreT({key: "ui.agent.block_role_picker_title"})} preference={{mode: 'commit', value: block.role, onCommit: next => commitRow(index, 'role', next)}} disabled={readOnly} />
                        </PreferenceGroup>
                        <View style={styles.blockContent}>
                            <ExpandablePromptInput label={coreT({key: "ui.common.content"})} disabled={readOnly} openEditor={() => openPromptEditor(block.name, block.content, v => { setDynamic(prev => prev.map((b, i) => (i === index ? {...b, content: v} : b))); commitContentNow(); })} renderInline={ctx => <PromptMacroTextInput tokens={tokens} value={block.content} onChangeText={v => { setDynamic(prev => prev.map((b, i) => (i === index ? {...b, content: v} : b))); scheduleContentCommit(); }} placeholder={coreT({key: "ui.agent.attach_macro_hint"})} disabled={readOnly} style={ctx.style} selection={ctx.selection} onSelectionChange={ctx.onSelectionChange} />} />
                        </View>
                    </View>
                ))}
            </View>
        </SettingsCard>
    );
}
