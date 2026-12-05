import React, {useState} from 'react';
import type {KeyboardTypeOptions} from 'react-native';
import {coreT} from '@/i18n/core';
import {TextInputDialog, type TextInputDialogOptions} from '@/ui/dialog/TextInputDialog';
import type {PreferenceRowProps} from '@/ui/preference-row/PreferenceRow';
import {PreferenceRow} from '@/ui/preference-row/PreferenceRow';
import {usePreferenceCommit} from '@/ui/preference-row/usePreferenceCommit';
import type {Preference} from '@/ui/preference-row/preference-value';
import {useToast} from '@/ui/toast/toast-context';

type Props = Omit<PreferenceRowProps, 'value' | 'valueEmpty' | 'control' | 'trailingIcon' | 'danger'> & {
    /** 两种模式共用；undefined（还没读到）时行禁用、显示「未填」、不可点。 */
    preference: Preference<string> | undefined;
    /** 弹窗标题，默认与 title 相同。 */
    dialogTitle?: string;
    placeholder?: string;
    /** 弹窗输入框的键盘类型，数字类字段传 number-pad / decimal-pad。 */
    keyboardType?: KeyboardTypeOptions;
    /** 弹窗输入框的自动大写策略；ID、地址这类字段传 'none'。 */
    autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
    /** 弹窗输入框是否自动更正；ID、地址这类字段传 false。 */
    autoCorrect?: boolean;
    /** 密码类：行上只显示圆点，弹窗里遮挡输入。 */
    secure?: boolean;
    /** 弹窗输入区的形态（多行铺开 / 等宽 / 粘贴 / 一键清空 / 眼睛切换），原样透传 TextInputDialog。 */
    dialogOptions?: TextInputDialogOptions;
    /** 返回错误文案即拒绝提交（文案由调用方给）；不传则不校验。 */
    validate?: (value: string) => string | undefined;
    /** 有值时替代 help 的小字。 */
    helpWhenSet?: string;
    disabled?: boolean;
};

const SECURE_MASK = '\u2022'.repeat(8);

/**
 * 单行文本偏好行：点行弹输入框，点「确定」立即生效。
 * - 「已保存」在发起时弹（此时弹窗已卸载）；失败时 usePreferenceCommit 再弹「设置失败」把它顶掉
 *   （ToastHost 的 showToast 会替换当前提示），它也会顶掉同一时刻页面上的其它提示。
 *   页面不要再在 onFailed 里 toast（会把「设置失败」顶掉）。
 * - 不替调用方 trim：弹窗输入原样交给 onChange / onCommit。
 */
export function PreferenceTextRow({testID, accessibilityLabel, title, help, icon, tintByName, preference, dialogTitle, placeholder, keyboardType, autoCapitalize, autoCorrect, secure, dialogOptions, validate, helpWhenSet, disabled = false}: Props) {
    const commit = usePreferenceCommit(preference);
    const value = commit.value;
    const {showToast} = useToast();
    const [open, setOpen] = useState(false);

    const hasValue = value !== undefined && value !== '';
    let shown = coreT({key: 'ui.common.unfilled'});
    if (hasValue && value !== undefined) {
        shown = secure ? SECURE_MASK : value;
    }

    return (
        <>
            <PreferenceRow testID={testID} accessibilityLabel={accessibilityLabel} title={title} help={hasValue && helpWhenSet ? helpWhenSet : help} icon={icon} tintByName={tintByName} value={shown} valueEmpty={!hasValue} trailingIcon="chevron" onPress={value !== undefined && !disabled ? () => setOpen(true) : undefined} disabled={disabled || value === undefined} />
            <TextInputDialog visible={open} title={dialogTitle ?? title} subtitle={dialogOptions?.subtitle} placeholder={placeholder} keyboardType={keyboardType} autoCapitalize={autoCapitalize} autoCorrect={autoCorrect} initialValue={value ?? ''} secureTextEntry={secure} multiline={dialogOptions?.multiline} rows={dialogOptions?.rows} monospace={dialogOptions?.monospace} paste={dialogOptions?.paste} clearable={dialogOptions?.clearable} secureToggle={dialogOptions?.secureToggle} validate={validate} testID={`${testID}-dialog`} onCancel={() => setOpen(false)} onSubmit={next => { setOpen(false); if (next !== value) { commit.apply(next); if (preference?.mode === 'commit') showToast(coreT({key: 'ui.common.field_saved', params: {name: dialogTitle ?? title}}), {kind: 'success'}); } }} />
        </>
    );
}
