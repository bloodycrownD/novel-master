/**
 * 「模型」区（comp-rest/C-3 自 AgentEditorForm 拆出）：
 * 扁平化的「专属模型」单选，空串代表默认(跟随)。编辑态即选即存（commit 模式）、
 * 新建草稿态只改本地表单（draft 模式）；偏好对象由父级接线（显示值走
 * unresolved 哨兵，提交走 commitModelSelect）。
 */
import React from 'react';
import {coreT} from '@/lib/utils/i18n/core';
import type {Preference} from '@/lib/logic/preference/preference-value';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferencePickerRow} from '@/ui/preference-row/PreferencePickerRow';

type Props = {
    modelPref: Preference<string>;
    options: ReadonlyArray<{value: string; label: string; help?: string}>;
    /** 只读态（内置智能体详情）：下拉禁点并灰显。 */
    readOnly?: boolean;
};

export function AgentEditorModelSection({modelPref, options, readOnly = false}: Props) {
    return (
        <PreferenceGroup title={coreT({key: "ui.common.model"})}>
            <PreferencePickerRow testID="agent-editor-model" accessibilityLabel={coreT({key: "ui.agent.model_dedicated"})} icon="cpu" title={coreT({key: "ui.agent.model_dedicated"})} items={options} sheetTitle={coreT({key: "ui.agent.model_picker_title"})} emptyLabel={coreT({key: "ui.agent.model_follow_option"})} emptyText={coreT({key: "ui.agent.no_models_hint"})} preference={modelPref} disabled={readOnly} />
        </PreferenceGroup>
    );
}
