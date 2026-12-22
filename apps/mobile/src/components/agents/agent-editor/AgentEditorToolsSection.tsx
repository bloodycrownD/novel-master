/**
 * 「工具策略」区（comp-rest/C-3 自 AgentEditorForm 拆出）：
 * 模式单选（编辑态 commit 行即选即存，新建草稿态只改本地表单）+ 白/黑名单
 * 清单（每行勾选即提交）。
 */
import React from 'react';
import {TOOL_MODE_OPTIONS} from '@/lib/logic/agents/agent-editor-state';
import type {ToolsMode} from '@/lib/model/agents/agent-editor-form';
import {coreT} from '@/lib/utils/i18n/core';
import type {Preference} from '@/lib/logic/preference/preference-value';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferencePickerRow} from '@/ui/preference-row/PreferencePickerRow';
import {ToolPolicyPicker} from '../ToolPolicyPicker';

type Props = {
    toolsModePref: Preference<ToolsMode>;
    toolsSelected: readonly string[];
    onToolsSelectedChange: (value: string[]) => void;
    /** 只读态（内置智能体详情）：模式下拉与工具选择器全禁用灰显。 */
    readOnly?: boolean;
};

export function AgentEditorToolsSection({toolsModePref, toolsSelected, onToolsSelectedChange, readOnly = false}: Props) {
    let listTitle: string | undefined;
    if (toolsModePref.value === 'allow') {
        listTitle = coreT({key: "ui.agent.allowlist_label"});
    } else if (toolsModePref.value === 'deny') {
        listTitle = coreT({key: "ui.agent.denylist_label"});
    }

    return (
        <>
            <PreferenceGroup title={coreT({key: "ui.agent.tools_section"})}>
                <PreferencePickerRow testID="agent-editor-tools-mode" accessibilityLabel={coreT({key: "ui.agent.tools_mode_label"})} icon="sliders" title={coreT({key: "ui.agent.tools_mode_label"})} items={TOOL_MODE_OPTIONS} sheetTitle={coreT({key: "ui.agent.tools_mode_picker_title"})} preference={toolsModePref} disabled={readOnly} />
            </PreferenceGroup>
            {listTitle != null ? <ToolPolicyPicker title={listTitle} selected={toolsSelected} onChange={onToolsSelectedChange} disabled={readOnly} /> : null}
        </>
    );
}
