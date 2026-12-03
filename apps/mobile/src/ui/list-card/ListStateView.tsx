/**
 * 列表页的状态视图：加载中 / 失败（可重试）/ 空（可带动作），三种都居中显示。
 */
import React from 'react';
import {ActivityIndicator, StyleSheet, Text, View} from 'react-native';
import {Button} from '@/ui/button/Button';
import {useTheme} from '@/ui/theme/ThemeContext';

type Props = {
    kind: 'loading' | 'error' | 'empty';
    message?: string;
    actionLabel?: string;
    onAction?: () => void;
    testID?: string;
};

export function ListStateView({kind, message, actionLabel, onAction, testID}: Props) {
    const {tokens} = useTheme();
    const color = kind === 'error' ? tokens.danger : tokens.textSecondary;

    return (
        <View style={styles.root} testID={testID} accessibilityLiveRegion={kind === 'error' ? 'polite' : undefined}>
            {kind === 'loading' ? <ActivityIndicator color={tokens.textSecondary} /> : null}
            {message ? <Text style={[styles.message, {color}]}>{message}</Text> : null}
            {actionLabel && onAction ? (
                <Button mode="text" tone={kind === 'error' ? 'danger' : 'primary'} onPress={onAction} testID={testID ? `${testID}-action` : undefined}>
                    {actionLabel}
                </Button>
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    root: {alignItems: 'center', gap: 8, marginTop: 32, paddingHorizontal: 24},
    message: {fontSize: 14, lineHeight: 20, textAlign: 'center'},
});
