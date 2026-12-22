/**
 * 「动态区」卡（comp-rest/C-3 自 AgentEditorForm 拆出）：
 * 区头「添加」入口、块列表（名称/角色/宏内容）与空态提示。只在区域开启时渲染。
 * 编辑态名称/角色行 commit 模式（确认即提交），新建草稿态只改本地表单；内容是
 * 宏链内联输入（连续键入流，乐观写入 + 父级去抖提交）与全屏编辑（退出即回填，
 * 回填后同样调度提交）双通道，已去「保存」按钮改「改了就存」。
 */
import React from 'react';
import {Text, View} from 'react-native';
import type {DynamicPromptBlock} from '@novel-master/core/model/prompt';
import {Result} from '@novel-master/core/common';
import {PROMPT_REGION_LABELS, ROLE_OPTIONS} from '@/lib/logic/agents/agent-editor-state';
import {coreT} from '@/lib/utils/i18n/core';
import {ExpandablePromptInput} from '../ExpandablePromptInput';
import {PromptMacroTextInput} from '../PromptMacroTextInput';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferencePickerRow} from '@/ui/preference-row/PreferencePickerRow';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';
import type {Preference} from '@/lib/logic/preference/preference-value';
import {SettingsCard} from '@/ui/preference-row/SettingsCard';
import {useTheme} from '@/ui/theme/ThemeContext';
import {styles} from '@/styles/components/agents/agent-editor/agent-editor-form.styles';
import {PromptBlockActions} from './PromptBlockActions';
import {PromptSectionHead} from './PromptSectionHead';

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
    /** 新建草稿态：块内行只改本地表单。 */
    draftMode?: boolean;
};

export function DynamicBlocksCard({label, dynamic, setDynamic, scheduleContentCommit, commitContentNow, commitRow, onAdd, onMove, onDelete, openPromptEditor, readOnly = false, draftMode = false}: Props) {
    const {tokens} = useTheme();
    const rowPref = <T extends string>(value: T, commit: (next: T) => Promise<Result<void, Error>>): Preference<T> => {
        const draftPref: Preference<T> = {mode: 'draft', value, onChange: next => { void commit(next); }};
        const commitPref: Preference<T> = {mode: 'commit', value, onCommit: commit};
        return draftMode ? draftPref : commitPref;
    };

    return (
        <SettingsCard>
            <PromptSectionHead label={label} onAdd={onAdd} disabled={readOnly} />
            {dynamic.length === 0 ? <Text style={styles.emptyHint}>{PROMPT_REGION_LABELS.emptyDynamicHint}</Text> : null}
            <View style={styles.blockList}>
                {dynamic.map((block, index) => (
                    <View key={`dynamic-block-${index}`} style={styles.blockCard}>
                        <View style={styles.blockHeader}>
                            <Text style={styles.blockName} numberOfLines={1}>{block.name}</Text>
                            <PromptBlockActions index={index} total={dynamic.length} onMove={onMove} onDelete={onDelete} disabled={readOnly} />
                        </View>
                        <PreferenceGroup>
                            <PreferenceTextRow testID={`agent-editor-dynamic-name-${index}`} accessibilityLabel={coreT({key: "ui.common.name"})} title={coreT({key: "ui.common.name"})} preference={rowPref(block.name, next => commitRow(index, 'name', next))} disabled={readOnly} />
                            <PreferencePickerRow testID={`agent-editor-dynamic-role-${index}`} accessibilityLabel={coreT({key: "ui.common.role"})} title={coreT({key: "ui.common.role"})} items={ROLE_OPTIONS} sheetTitle={coreT({key: "ui.agent.block_role_picker_title"})} preference={rowPref(block.role, next => commitRow(index, 'role', next))} disabled={readOnly} />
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
