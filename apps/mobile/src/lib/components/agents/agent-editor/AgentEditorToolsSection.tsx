/**
 * 「工具策略」区（comp-rest/C-3 自 AgentEditorForm 拆出）：
 * 模式单选 + 白/黑名单清单；默认模式的内置工具计数取
 * BUILTIN_TOOL_CATALOG.length（mcp 占位含内，自动为 12），i18n 文案里的
 * 工具枚举串为硬编码源码锁（__tests__/agent-editor-form-tool-count.test.tsx
 * 行为断言锁展示文案），改内置工具时需同步那里的枚举。
 */
import React from 'react';
import {BUILTIN_TOOL_CATALOG, TOOL_MODE_OPTIONS, type ToolsMode} from '@/config-forms/agent';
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
                <PreferencePickerRow testID="agent-editor-tools-mode" accessibilityLabel={coreT({key: "ui.agent.tools_mode_label"})} icon="sliders" title={coreT({key: "ui.agent.tools_mode_label"})} help={toolsMode === 'default' ? coreT({key: "ui.agent.builtin_tools_hint", params: {count: String(BUILTIN_TOOL_CATALOG.length)}}) : undefined} items={TOOL_MODE_OPTIONS} sheetTitle={coreT({key: "ui.agent.tools_mode_picker_title"})} preference={{mode: 'draft', value: toolsMode, onChange: onToolsModeChange}} disabled={readOnly} />
            </PreferenceGroup>
            {listTitle != null ? <ToolPolicyPicker title={listTitle} selected={toolsSelected} onChange={onToolsSelectedChange} disabled={readOnly} /> : null}
        </>
    );
}
