/**
 * 「基本信息」区（comp-rest/C-3 自 AgentEditorForm 拆出）：
 * 名称、作用域、描述、YAML 导入/导出。编辑态全部是 commit 行（弹窗确认即落库，
 * 已去「保存」按钮改「改了就存」）；新建草稿态只改本地表单，且不提供
 * YAML 导入/导出（还没有已落盘定义），偏好对象由父级接线。
 */
import React from 'react';
import {MODE_OPTIONS} from '@/lib/logic/agents/agent-editor-state';
import type {AgentMode} from '@/lib/model/agents/agent-editor-form';
import {coreT} from '@/lib/utils/i18n/core';
import type {Preference} from '@/lib/logic/preference/preference-value';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceLinkRow} from '@/ui/preference-row/PreferenceLinkRow';
import {PreferenceLongTextBoxRow} from '@/ui/preference-row/PreferenceLongTextBoxRow';
import {PreferencePickerRow} from '@/ui/preference-row/PreferencePickerRow';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';

type Props = {
    namePref: Preference<string>;
    modePref: Preference<AgentMode>;
    descriptionPref: Preference<string>;
    onImportYaml: () => void;
    onExportYaml: () => void;
    /** 只读态（内置智能体详情）：YAML 导入/导出与各输入控件全禁用灰显。 */
    readOnly?: boolean;
    /** 新建草稿态没有已落盘定义，YAML 导入/导出入口不提供。 */
    showYamlActions?: boolean;
};

export function AgentEditorBasicSection({namePref, modePref, descriptionPref, onImportYaml, onExportYaml, readOnly = false, showYamlActions = true}: Props) {
    return (
        <PreferenceGroup title={coreT({key: "ui.agent.basic_info"})}>
            <PreferenceTextRow testID="agent-editor-name" accessibilityLabel={coreT({key: "ui.common.name"})} icon="edit" title={coreT({key: "ui.common.name"})} preference={namePref} disabled={readOnly} />
            <PreferencePickerRow testID="agent-editor-scope" accessibilityLabel={coreT({key: "ui.agent.scope"})} icon="branch" title={coreT({key: "ui.agent.scope"})} items={MODE_OPTIONS} sheetTitle={coreT({key: "ui.agent.scope_picker_title"})} preference={modePref} disabled={readOnly} />
            <PreferenceLongTextBoxRow testID="agent-editor-description" accessibilityLabel={coreT({key: "ui.common.description"})} title={coreT({key: "ui.common.description"})} placeholder={coreT({key: "ui.agent.description_placeholder"})} preference={descriptionPref} disabled={readOnly} />
            {showYamlActions ? (
                <>
                    <PreferenceLinkRow testID="agent-editor-import-yaml" accessibilityLabel={coreT({key: "ui.agent.import_yaml"})} icon="import" title={coreT({key: "ui.agent.import_yaml"})} onPress={onImportYaml} disabled={readOnly} />
                    <PreferenceLinkRow testID="agent-editor-export-yaml" accessibilityLabel={coreT({key: "ui.agent.export_yaml"})} icon="export" title={coreT({key: "ui.agent.export_yaml"})} onPress={onExportYaml} disabled={readOnly} />
                </>
            ) : null}
        </PreferenceGroup>
    );
}
