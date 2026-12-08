/**
 * 确认框（AppDialog）。visible 为 false 时整个卸载，回调只在用户操作时触发。
 * 确认钮的白字是 paper 的 textColor props（非样式），经 useUnistyles 取主题值。
 */
import React from 'react';
import {Text, View} from 'react-native';
import {useUnistyles} from 'react-native-unistyles';
import {coreT} from '@/lib/infra/i18n/core';
import {Button as AppButton} from '@/ui/button/Button';
import {confirmDialogStyles as styles} from '@/styles/ui/dialog/ConfirmDialog.styles';
import {AppDialog} from './AppDialog';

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
    /** 三按钮的中间位（如「稍后」），渲染在取消与确认之间；文字按钮。 */
    middleLabel?: string;
    onMiddle?: () => void;
    /** 不渲染取消钮（单按钮纯告知弹窗）；遮罩 / 返回键仍走 onCancel。 */
    hideCancel?: boolean;
    testID?: string;
};

export function ConfirmDialog({visible, title, message, confirmLabel = coreT({key: 'ui.common.confirm'}), cancelLabel = coreT({key: 'ui.common.cancel'}), danger = false, loading = false, onConfirm, onCancel, middleLabel, onMiddle, hideCancel = false, testID}: Props) {
    const {theme} = useUnistyles();

    if (!visible) {
        return null;
    }

    return (
        <AppDialog visible title={title} onDismiss={onCancel} testID={testID}>
            {message ? <Text style={styles.message}>{message}</Text> : null}
            <View style={[styles.actions, message == null && styles.actionsTight]}>
                {hideCancel ? null : (
                    <AppButton mode="text" tone="neutral" onPress={onCancel}>
                        {cancelLabel}
                    </AppButton>
                )}
                {middleLabel != null && onMiddle != null ? (
                    <AppButton mode="text" tone="neutral" onPress={onMiddle}>
                        {middleLabel}
                    </AppButton>
                ) : null}
                <AppButton mode="contained" tone={danger ? 'danger' : 'primary'} foreground={theme.alwaysWhite} loading={loading} onPress={onConfirm}>
                    {confirmLabel}
                </AppButton>
            </View>
        </AppDialog>
    );
}
