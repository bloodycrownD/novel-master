/**
 * 「基本信息」区（comp-rest/C-3 自 AgentEditorForm 拆出）：
 * 名称、作用域、描述、YAML 导入/导出。全部是草稿行，随页面底部「保存」一起落库。
 */
import React from 'react';
import {MODE_OPTIONS, type AgentMode} from '@/config-forms/agent';
import {coreT} from '@/i18n/core';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceLinkRow} from '@/ui/preference-row/PreferenceLinkRow';
import {PreferenceLongTextRow} from '@/ui/preference-row/PreferenceLongTextRow';
import {PreferencePickerRow} from '@/ui/preference-row/PreferencePickerRow';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';

type Props = {
    name: string;
    onNameChange: (value: string) => void;
    mode: AgentMode;
    onModeChange: (value: AgentMode) => void;
    description: string;
    onDescriptionChange: (value: string) => void;
    onImportYaml: () => void;
    onExportYaml: () => void;
    /** 只读态（内置智能体详情）：YAML 导入/导出与各输入控件全禁用灰显。 */
    readOnly?: boolean;
};

export function AgentEditorBasicSection({name, onNameChange, mode, onModeChange, description, onDescriptionChange, onImportYaml, onExportYaml, readOnly = false}: Props) {
    return (
        <PreferenceGroup title={coreT({key: "ui.agent.basic_info"})}>
            <PreferenceTextRow testID="agent-editor-name" accessibilityLabel={coreT({key: "ui.common.name"})} icon="edit" title={coreT({key: "ui.common.name"})} preference={{mode: 'draft', value: name, onChange: onNameChange}} disabled={readOnly} />
            <PreferencePickerRow testID="agent-editor-scope" accessibilityLabel={coreT({key: "ui.agent.scope"})} icon="branch" title={coreT({key: "ui.agent.scope"})} items={MODE_OPTIONS} sheetTitle={coreT({key: "ui.agent.scope_picker_title"})} preference={{mode: 'draft', value: mode, onChange: onModeChange}} disabled={readOnly} />
            <PreferenceLongTextRow testID="agent-editor-description" accessibilityLabel={coreT({key: "ui.common.description"})} icon="doc" title={coreT({key: "ui.common.description"})} help={coreT({key: "ui.agent.description_hint"})} placeholder={coreT({key: "ui.agent.description_placeholder"})} preference={{mode: 'draft', value: description, onChange: onDescriptionChange}} disabled={readOnly} />
            <PreferenceLinkRow testID="agent-editor-import-yaml" accessibilityLabel={coreT({key: "ui.agent.import_yaml"})} icon="import" title={coreT({key: "ui.agent.import_yaml"})} onPress={onImportYaml} disabled={readOnly} />
            <PreferenceLinkRow testID="agent-editor-export-yaml" accessibilityLabel={coreT({key: "ui.agent.export_yaml"})} icon="export" title={coreT({key: "ui.agent.export_yaml"})} onPress={onExportYaml} disabled={readOnly} />
        </PreferenceGroup>
    );
}
