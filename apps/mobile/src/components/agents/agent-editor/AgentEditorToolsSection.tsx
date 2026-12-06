/**
 * 「工具策略」区（comp-rest/C-3 自 AgentEditorForm 拆出）：
 * 模式单选 + 白/黑名单清单。
 */
import React from 'react';
import {TOOL_MODE_OPTIONS, type ToolsMode} from '@/lib/logic/agents/agent-editor-state';
import {coreT} from '@/i18n/core';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferencePickerRow} from '@/ui/preference-row/PreferencePickerRow';
import {ToolPolicyPicker} from '../ToolPolicyPicker';

type Props = {
    toolsMode: ToolsMode;
    onToolsModeChange: (value: ToolsMode) => void;
    toolsSelected: readonly string[];
    onToolsSelectedChange: (value: string[]) => void;
    /** 只读态（内置智能体详情）：模式下拉与工具选择器全禁用灰显。 */
    readOnly?: boolean;
};

export function AgentEditorToolsSection({toolsMode, onToolsModeChange, toolsSelected, onToolsSelectedChange, readOnly = false}: Props) {
    let listTitle: string | undefined;
    if (toolsMode === 'allow') {
        listTitle = coreT({key: "ui.agent.allowlist_label"});
    } else if (toolsMode === 'deny') {
        listTitle = coreT({key: "ui.agent.denylist_label"});
    }

    return (
        <>
            <PreferenceGroup title={coreT({key: "ui.agent.tools_section"})}>
                <PreferencePickerRow testID="agent-editor-tools-mode" accessibilityLabel={coreT({key: "ui.agent.tools_mode_label"})} icon="sliders" title={coreT({key: "ui.agent.tools_mode_label"})} items={TOOL_MODE_OPTIONS} sheetTitle={coreT({key: "ui.agent.tools_mode_picker_title"})} preference={{mode: 'draft', value: toolsMode, onChange: onToolsModeChange}} disabled={readOnly} />
            </PreferenceGroup>
            {listTitle != null ? <ToolPolicyPicker title={listTitle} selected={toolsSelected} onChange={onToolsSelectedChange} disabled={readOnly} /> : null}
        </>
    );
}
