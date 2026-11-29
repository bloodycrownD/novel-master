/**
 * 确认框（DialogWindow + Dialog）。visible 为 false 时整个卸载，回调只在用户操作时触发。
 */
import React from 'react';
import {Dialog, Text} from 'react-native-paper';
import {coreT} from '@/i18n/core';
import {useTheme} from '@/ui/theme/ThemeContext';
import {Button as AppButton} from '@/ui/button/Button';
import {DialogWindow} from './DialogWindow';

type Props = {
    visible: boolean;
    title: string;
    message?: string;
    confirmLabel?: string;
    cancelLabel?: string;
    danger?: boolean;
    loading?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
    testID?: string;
};

export function ConfirmDialog({visible, title, message, confirmLabel = coreT({key: 'ui.common.confirm'}), cancelLabel = coreT({key: 'ui.common.cancel'}), danger = false, loading = false, onConfirm, onCancel, testID}: Props) {
    const {tokens} = useTheme();

    if (!visible) {
        return null;
    }

    return (
        <DialogWindow visible={visible} onRequestClose={onCancel}>
            <Dialog visible dismissable dismissableBackButton onDismiss={onCancel} style={{backgroundColor: tokens.surfaceElevated}} testID={testID}>
                <Dialog.Title style={{color: tokens.text}}>{title}</Dialog.Title>
                <Dialog.Content>
                    {message ? (
                        <Text variant="bodyMedium" style={{color: tokens.textSecondary}}>
                            {message}
                        </Text>
                    ) : null}
                </Dialog.Content>
                <Dialog.Actions>
                    <AppButton mode="text" tone="neutral" onPress={onCancel}>
                        {cancelLabel}
                    </AppButton>
                    <AppButton mode="text" tone={danger ? 'danger' : 'primary'} loading={loading} onPress={onConfirm}>
                        {confirmLabel}
                    </AppButton>
                </Dialog.Actions>
            </Dialog>
        </DialogWindow>
    );
}
