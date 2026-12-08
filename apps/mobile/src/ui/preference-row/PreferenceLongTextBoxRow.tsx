/**
 * 长文本盒行（风格稿 skill-forms 的 .lrow）：第一行左侧字段名、右侧铅笔，下方一块只读文本区
 * 完整显示值（自动换行、有几行高就几行高，不截断），没填显示占位。点铅笔或点文本区弹
 * TextInputDialog（多行、允许换行），确认经 preference 回传，取消不改；提交与「已保存」
 * toast 逻辑同 PreferenceTextRow。文本区是纯展示（Text，不是 TextInput）。
 * 值文字一律淡灰：有值 textSecondary、无值 textTertiary（负责人 2026-12-07 拍板）。
 * LineIcon 的 color 是 props（非样式），经 useUnistyles 取主题值。
 */
import React, {useState} from 'react';
import {Pressable, Text, View} from 'react-native';
import {useUnistyles} from 'react-native-unistyles';
import {coreT} from '@/lib/infra/i18n/core';
import {TextInputDialog} from '@/ui/dialog/TextInputDialog';
import {LineIcon} from '@/ui/icons/line-icons';
import type {PreferenceRowProps} from '@/ui/preference-row/PreferenceRow';
import type {Preference} from '@/lib/logic/preference/preference-value';
import {usePreferenceCommit} from '@/ui/preference-row/usePreferenceCommit';
import {preferenceLongTextBoxRowStyles as styles} from '@/styles/ui/preference-row/PreferenceLongTextBoxRow.styles';
import {useToast} from '@/ui/toast/toast-context';

type Props = Omit<PreferenceRowProps, 'value' | 'valueEmpty' | 'control' | 'trailingIcon' | 'badge' | 'badgeTone' | 'wrapValue' | 'danger' | 'onPress' | 'icon' | 'tintByName'> & {
    /** 两种模式共用；undefined（还没读到）时行禁用、显示「未填」、不可点。 */
    preference: Preference<string> | undefined;
    /** 弹窗标题，默认与 title 相同。 */
    dialogTitle?: string;
    /** 文本区（已读到但没填时）与弹窗输入框共用的占位文案。 */
    placeholder?: string;
    /** 弹窗输入区的自动大写策略；ID、地址这类字段传 'none'。 */
    autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
    /** 弹窗输入区是否自动更正；ID、地址这类字段传 false。 */
    autoCorrect?: boolean;
    /** 返回错误文案即拒绝提交（弹窗内拦，不关窗）。 */
    validate?: (value: string) => string | undefined;
    disabled?: boolean;
};

export function PreferenceLongTextBoxRow({testID, accessibilityLabel, title, help, preference, dialogTitle, placeholder, autoCapitalize, autoCorrect, validate, disabled = false}: Props) {
    const {theme} = useUnistyles();
    const commit = usePreferenceCommit(preference);
    const value = commit.value;
    const {showToast} = useToast();
    const [open, setOpen] = useState(false);

    const hasValue = value !== undefined && value !== '';
    const editable = value !== undefined && !disabled;
    const openDialog = () => setOpen(true);

    let shown = coreT({key: 'ui.common.unfilled'});
    if (value !== undefined && value !== '') {
        shown = value;
    } else if (value !== undefined && placeholder != null && placeholder !== '') {
        shown = placeholder;
    }

    const head = (
        <View style={styles.head}>
            <View style={styles.main}>
                <Text style={styles.title}>{title}</Text>
                {help ? (
                    <Text numberOfLines={2} style={styles.help}>
                        {help}
                    </Text>
                ) : null}
            </View>
            {editable ? (
                <Pressable testID={`${testID}-edit`} role="button" accessibilityLabel={coreT({key: 'ui.common.edit'})} onPress={openDialog} hitSlop={6} style={styles.editBox}>
                    <LineIcon name="edit" size={18} color={theme.textSecondary} />
                </Pressable>
            ) : (
                <View style={styles.editBox}>
                    <LineIcon name="edit" size={18} color={theme.textTertiary} />
                </View>
            )}
        </View>
    );
    // 文本区是只读展示：值文字一律淡灰（有值 textSecondary、无值占位 textTertiary），
    // 不分禁用与否，也不靠行级透明度把全色文字压淡。
    const box = (
        <Text style={styles.boxText(hasValue)}>{shown}</Text>
    );

    return (
        <>
            <View testID={testID} accessibilityLabel={accessibilityLabel} style={[styles.row, (disabled || value === undefined) && styles.rowDisabled]}>
                {head}
                {editable ? (
                    <Pressable testID={`${testID}-box`} role="button" accessibilityLabel={accessibilityLabel} onPress={openDialog} style={styles.box}>
                        {box}
                    </Pressable>
                ) : (
                    <View testID={`${testID}-box`} style={styles.box}>
                        {box}
                    </View>
                )}
            </View>
            <TextInputDialog visible={open} title={dialogTitle ?? title} placeholder={placeholder} autoCapitalize={autoCapitalize} autoCorrect={autoCorrect} initialValue={value ?? ''} multiline validate={validate} testID={`${testID}-dialog`} onCancel={() => setOpen(false)} onSubmit={next => { setOpen(false); if (next !== value) { commit.apply(next); if (preference?.mode === 'commit') showToast(coreT({key: 'ui.common.field_saved', params: {name: dialogTitle ?? title}}), {kind: 'success'}); } }} />
        </>
    );
}
