/**
 * 文本输入弹窗（AppDialog + 填充式输入框）。visible 为 false 时整个卸载，输入值随之清空。
 */
import React, {useState} from 'react';
import {StyleSheet, Text, TextInput, View, type KeyboardTypeOptions, type NativeSyntheticEvent, type TextInputFocusEventData} from 'react-native';
import {Scheme} from '@/ui/theme/scheme';
import {coreT} from '@/i18n/core';
import {useTheme} from '@/ui/theme/ThemeContext';
import {Button as AppButton} from '@/ui/button/Button';
import {AppDialog} from './AppDialog';

type Props = {
    visible: boolean;
    title: string;
    label?: string;
    placeholder?: string;
    /** 输入框键盘类型，默认 default。 */
    keyboardType?: KeyboardTypeOptions;
    /** 自动大写策略；ID、地址这类字段传 'none'。不传用系统默认。 */
    autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
    /** 是否自动更正；ID、地址这类字段传 false。不传用系统默认。 */
    autoCorrect?: boolean;
    initialValue?: string;
    confirmLabel?: string;
    loading?: boolean;
    /** 密码类字段：输入遮挡（行上不回显明文，只在弹窗里改）。 */
    secureTextEntry?: boolean;
    /** 打开即聚焦输入框（新建 / 重命名文件这类「弹出来就是为了打字」的场景）。 */
    autoFocus?: boolean;
    /** 返回错误文案即拒绝提交；不传则不校验。 */
    validate?: (value: string) => string | undefined;
    onSubmit: (value: string) => void;
    onCancel: () => void;
    testID?: string;
};

export function TextInputDialog({visible, ...rest}: Props) {
    // 可见才挂载输入部分：草稿 state 随它卸载清空，上一次的输入不会漏到下一次。
    if (!visible) {
        return null;
    }
    return <TextInputDialogBody {...rest} />;
}

type BodyProps = Omit<Props, 'visible'>;

// nm-style: keep-local — React rules of hooks：useState 不能挂在早退 return 之后；visible=false
// 时整个卸载 Body 以重置草稿 state，内联会把 useState 变成条件调用。
function TextInputDialogBody({title, label, placeholder, keyboardType = 'default', autoCapitalize, autoCorrect, initialValue = '', confirmLabel = coreT({key: 'ui.common.confirm'}), loading = false, secureTextEntry = false, autoFocus = false, validate, onSubmit, onCancel, testID}: BodyProps) {
    const {tokens} = useTheme();
    const [value, setValue] = useState(initialValue);
    const [focused, setFocused] = useState(false);
    const error = validate?.(value);

    const submit = () => {
        if (error == null && !loading) {
            onSubmit(value);
        }
    };

    // 填充式输入框：浅底圆角，聚焦时描主色边、底色微带主色；出错描 danger 边、文字变 danger。
    let borderColor = 'transparent';
    let fieldBackground = tokens.surfaceVariant;
    if (error != null) {
        borderColor = tokens.danger;
    } else if (focused) {
        borderColor = tokens.primary;
        fieldBackground = Scheme.withAlpha(tokens.primary, 0.06);
    }

    return (
        <AppDialog visible title={title} onDismiss={onCancel} testID={testID}>
            <View testID={testID == null ? undefined : `${testID}-field`} style={[styles.field, {borderColor, backgroundColor: fieldBackground, borderRadius: tokens.fieldCornerRadius}]}>
                <TextInput
                    value={value}
                    onChangeText={setValue}
                    placeholder={placeholder}
                    placeholderTextColor={tokens.textTertiary}
                    accessibilityLabel={label}
                    keyboardType={keyboardType}
                    autoCapitalize={autoCapitalize}
                    autoCorrect={autoCorrect}
                    secureTextEntry={secureTextEntry}
                    autoFocus={autoFocus}
                    testID={testID == null ? undefined : `${testID}-input`}
                    onFocus={() => setFocused(true)}
                    onBlur={() => setFocused(false)}
                    onSubmitEditing={submit}
                    returnKeyType="done"
                    selectionColor={tokens.primary}
                    style={[styles.input, {color: error != null ? tokens.danger : tokens.text}]}
                />
            </View>
            {error ? (
                <Text style={[styles.hint, {color: tokens.danger}]}>{error}</Text>
            ) : null}
            <View style={styles.actions}>
                <AppButton mode="text" tone="neutral" foreground={tokens.textTertiary} testID={testID == null ? undefined : `${testID}-cancel`} onPress={onCancel}>
                    {coreT({key: 'ui.common.cancel'})}
                </AppButton>
                <AppButton mode="contained" tone="primary" foreground={tokens.alwaysWhite} testID={testID == null ? undefined : `${testID}-submit`} loading={loading} disabled={error != null} onPress={submit}>
                    {confirmLabel}
                </AppButton>
            </View>
        </AppDialog>
    );
}

const styles = StyleSheet.create({
    field: {height: 46, borderWidth: 1.5, justifyContent: 'center'},
    input: {fontSize: 15, paddingVertical: 0, paddingHorizontal: 14},
    hint: {fontSize: 12, marginTop: 6, marginLeft: 4},
    actions: {flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: 14},
});
