/**
 * 「模型」区（comp-rest/C-3 自 AgentEditorForm 拆出）：
 * 扁平化的「专属模型」单选，空串代表默认(跟随)。
 */
import React from 'react';
import {coreT} from '@/i18n/core';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferencePickerRow} from '@/ui/preference-row/PreferencePickerRow';

type Props = {
    value: string;
    onChange: (id: string) => void;
    options: ReadonlyArray<{value: string; label: string; help?: string}>;
    /** 只读态（内置智能体详情）：下拉禁点并灰显。 */
    readOnly?: boolean;
};

export function AgentEditorModelSection({value, onChange, options, readOnly = false}: Props) {
    return (
        <PreferenceGroup title={coreT({key: "ui.common.model"})}>
            <PreferencePickerRow testID="agent-editor-model" accessibilityLabel={coreT({key: "ui.agent.model_dedicated"})} icon="cpu" title={coreT({key: "ui.agent.model_dedicated"})} help={coreT({key: "ui.agent.model_follow_hint"})} items={options} sheetTitle={coreT({key: "ui.agent.model_picker_title"})} emptyLabel={coreT({key: "ui.agent.model_follow_option"})} emptyText={coreT({key: "ui.agent.no_models_hint"})} preference={{mode: 'draft', value, onChange}} disabled={readOnly} />
        </PreferenceGroup>
    );
}
