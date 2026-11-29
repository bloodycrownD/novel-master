/**
 * 文本输入弹窗（DialogWindow + Dialog）。visible 为 false 时整个卸载，输入值随之清空。
 */
import React, {useState} from 'react';
import {Dialog, Text, TextInput} from 'react-native-paper';
import {coreT} from '@/i18n/core';
import {useTheme} from '@/ui/theme/ThemeContext';
import {Button as AppButton} from '@/ui/button/Button';
import {DialogWindow} from './DialogWindow';

type Props = {
    visible: boolean;
    title: string;
    label?: string;
    placeholder?: string;
    initialValue?: string;
    confirmLabel?: string;
    loading?: boolean;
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
function TextInputDialogBody({title, label, placeholder, initialValue = '', confirmLabel = coreT({key: 'ui.common.confirm'}), loading = false, validate, onSubmit, onCancel, testID}: BodyProps) {
    const {tokens} = useTheme();
    const [value, setValue] = useState(initialValue);
    const error = validate?.(value);

    const submit = () => {
        if (error == null && !loading) {
            onSubmit(value);
        }
    };

    return (
        <DialogWindow visible={true} onRequestClose={onCancel}>
            <Dialog visible dismissable dismissableBackButton onDismiss={onCancel} style={{backgroundColor: tokens.surfaceElevated}} testID={testID}>
                <Dialog.Title style={{color: tokens.text}}>{title}</Dialog.Title>
                <Dialog.Content>
                    <TextInput label={label} placeholder={placeholder} value={value} error={error != null} onChangeText={setValue} textColor={tokens.text} activeOutlineColor={tokens.primary} outlineColor={tokens.outline} onSubmitEditing={submit} returnKeyType="done" />
                    {error ? (
                        <Text variant="bodySmall" style={{color: tokens.danger}}>
                            {error}
                        </Text>
                    ) : null}
                </Dialog.Content>
                <Dialog.Actions>
                    <AppButton mode="text" tone="neutral" onPress={onCancel}>
                        {coreT({key: 'ui.common.cancel'})}
                    </AppButton>
                    <AppButton mode="text" tone="primary" loading={loading} disabled={error != null} onPress={submit}>
                        {confirmLabel}
                    </AppButton>
                </Dialog.Actions>
            </Dialog>
        </DialogWindow>
    );
}
