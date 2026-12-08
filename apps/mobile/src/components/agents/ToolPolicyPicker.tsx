/**
 * 工具白名单/黑名单清单：每个工具一行（名称 + 说明），行尾开关直接切换选中，
 * 改了就写回页面草稿。组标题下的计数小字沿用原触发行的「已选 / 未选 / 全部」文案。
 */
import React from 'react';
import {AgentToolCatalog} from '@/lib/logic/agents/agent-tool-catalog';
import {coreT} from '@/lib/infra/i18n/core';
import {ListRow} from '@/ui/list-card/ListRow';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceSwitch} from '@/ui/preference-row/PreferenceSwitch';

const ENTRIES = AgentToolCatalog.get().flatMap(group => group.entries);

type Props = {
    /** 组标题（白名单 / 黑名单）。 */
    title: string;
    selected: readonly string[];
    onChange: (selected: string[]) => void;
    /** 禁用态（只读详情）：各开关禁点并灰显。 */
    disabled?: boolean;
};

export function ToolPolicyPicker({title, selected, onChange, disabled = false}: Props) {
    const total = ENTRIES.length;
    let countHint: string;
    if (selected.length === 0) {
        countHint = coreT({key: "ui.agent.no_tools_selected", params: {total: String(total)}});
    } else if (selected.length >= total) {
        countHint = coreT({key: "ui.agent.all_tools_selected", params: {total: String(total)}});
    } else {
        countHint = coreT({key: "ui.agent.selected_tools_aria", params: {selected: String(selected.length), total: String(total)}});
    }

    return (
        <PreferenceGroup title={title} hint={countHint} testID="tool-policy">
            {ENTRIES.map(item => {
                const active = selected.includes(item.name);
                const toggleTool = () => onChange(active ? selected.filter(n => n !== item.name) : [...selected, item.name]);
                return (
                    <ListRow key={item.name} testID={`tool-policy-row-${item.name}`} accessibilityLabel={item.name} title={item.label} help={item.description} onPress={toggleTool} disabled={disabled} trailing={<PreferenceSwitch value={active} onChange={toggleTool} disabled={disabled} accessibilityLabel={item.name} testID={`tool-policy-switch-${item.name}`} />} />
                );
            })}
        </PreferenceGroup>
    );
}
