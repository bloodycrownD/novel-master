/**
 * 「动态区」卡（comp-rest/C-3 自 AgentEditorForm 拆出）：
 * 区头「添加」入口、块列表（名称/角色/宏内容）与空态提示。只在区域开启时渲染。
 */
import React from 'react';
import {Text, View} from 'react-native';
import type {DynamicPromptBlock} from '@novel-master/core/prompt';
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
    setDynamic: (apply: (prev: DynamicPromptBlock[]) => DynamicPromptBlock[]) => void;
    onAdd: () => void;
    onMove: (index: number, dir: -1 | 1) => void;
    onDelete: (index: number) => void;
    openPromptEditor: (title: string, text: string, onSaved: (text: string) => void) => void;
    /** 只读态（内置智能体详情）：添加/块操作/输入全禁用灰显。 */
    readOnly?: boolean;
};

export function DynamicBlocksCard({label, dynamic, setDynamic, onAdd, onMove, onDelete, openPromptEditor, readOnly = false}: Props) {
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
                            <PreferenceTextRow testID={`agent-editor-dynamic-name-${index}`} accessibilityLabel={coreT({key: "ui.common.name"})} title={coreT({key: "ui.common.name"})} preference={{mode: 'draft', value: block.name, onChange: v => setDynamic(prev => prev.map((b, i) => (i === index ? {...b, name: v} : b)))}} disabled={readOnly} />
                            <PreferencePickerRow testID={`agent-editor-dynamic-role-${index}`} accessibilityLabel={coreT({key: "ui.common.role"})} title={coreT({key: "ui.common.role"})} items={ROLE_OPTIONS} sheetTitle={coreT({key: "ui.agent.block_role_picker_title"})} preference={{mode: 'draft', value: block.role, onChange: role => setDynamic(prev => prev.map((b, i) => (i === index ? {...b, role} : b)))}} disabled={readOnly} />
                        </PreferenceGroup>
                        <View style={styles.blockContent}>
                            <ExpandablePromptInput label={coreT({key: "ui.common.content"})} disabled={readOnly} openEditor={() => openPromptEditor(block.name, block.content, v => setDynamic(prev => prev.map((b, i) => (i === index ? {...b, content: v} : b))))} renderInline={ctx => <PromptMacroTextInput tokens={tokens} value={block.content} onChangeText={v => setDynamic(prev => prev.map((b, i) => (i === index ? {...b, content: v} : b)))} placeholder={coreT({key: "ui.agent.attach_macro_hint"})} disabled={readOnly} style={ctx.style} selection={ctx.selection} onSelectionChange={ctx.onSelectionChange} />} />
                        </View>
                    </View>
                ))}
            </View>
        </SettingsCard>
    );
}
