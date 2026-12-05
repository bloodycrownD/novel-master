import React, {useState} from 'react';
import {coreT} from '@/i18n/core';
import {PreferenceRow} from '@/ui/preference-row/PreferenceRow';
import {PreferenceTextEditorScreen} from '@/ui/preference-row/PreferenceTextEditorScreen';
import {usePreferenceCommit} from '@/ui/preference-row/usePreferenceCommit';
import type {Preference} from '@/ui/preference-row/preference-value';
import type {PreferenceRowProps} from '@/ui/preference-row/PreferenceRow';
import {useToast} from '@/ui/toast/toast-context';

type Props = Omit<PreferenceRowProps, 'value' | 'valueEmpty' | 'control' | 'trailingIcon' | 'danger'> & {
    preference: Preference<string> | undefined;
    /** 编辑页标题，默认与 title 相同。 */
    editorTitle?: string;
    /** 编辑页输入区的占位文案。 */
    placeholder?: string;
    /** 编辑页输入区的自动大写策略；地址这类字段传 'none'。 */
    autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
    /** 编辑页输入区是否自动更正；地址这类字段传 false。 */
    autoCorrect?: boolean;
    /** 返回错误文案即拒绝提交：编辑页没有错误区，用 toast 显示。 */
    validate?: (value: string) => string | undefined;
    disabled?: boolean;
};

const SUMMARY_LENGTH = 30;

/** 长文本偏好行：行上只显示单行摘要，点行进全屏编辑页（右上返回不保存，底部「完成」提交）。 */
export function PreferenceLongTextRow({testID, accessibilityLabel, title, help, icon, tintByName, preference, editorTitle, placeholder, autoCapitalize, autoCorrect, validate, disabled = false}: Props) {
    const commit = usePreferenceCommit(preference);
    const value = commit.value;
    const {showToast} = useToast();
    const [open, setOpen] = useState(false);

    const hasValue = value !== undefined && value !== '';
    const shown = hasValue && value !== undefined ? value.replace(/\s+/g, ' ').slice(0, SUMMARY_LENGTH) : coreT({key: 'ui.common.unfilled'});

    return (
        <>
            <PreferenceRow testID={testID} accessibilityLabel={accessibilityLabel} title={title} help={hasValue ? undefined : help} icon={icon} tintByName={tintByName} value={shown} valueEmpty={!hasValue} trailingIcon="chevron" onPress={value !== undefined && !disabled ? () => setOpen(true) : undefined} disabled={disabled || value === undefined} />
            <PreferenceTextEditorScreen visible={open} title={editorTitle ?? title} placeholder={placeholder} autoCapitalize={autoCapitalize} autoCorrect={autoCorrect} initialValue={value ?? ''} onRequestClose={() => setOpen(false)} onSubmit={next => { const error = validate?.(next); if (error != null) { showToast(error, {kind: 'error'}); return; } setOpen(false); if (next !== value) { commit.apply(next); if (preference?.mode === 'commit') showToast(coreT({key: 'ui.common.field_saved', params: {name: editorTitle ?? title}}), {kind: 'success'}); } }} testID={`${testID}-editor`} />
        </>
    );
}
