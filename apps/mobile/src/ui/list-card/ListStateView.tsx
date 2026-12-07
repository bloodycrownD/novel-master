/**
 * 列表页的状态视图：加载中 / 失败（可重试）/ 空（可带动作），三种都居中显示。
 * ActivityIndicator 的 color 是 props（非样式），经 useUnistyles 取主题值。
 */
import React from 'react';
import {ActivityIndicator, Text, View} from 'react-native';
import {useUnistyles} from 'react-native-unistyles';
import {Button} from '@/ui/button/Button';
import {listStateViewStyles as styles} from '@/styles/ui/list-card/ListStateView.styles';

type Props = {
    kind: 'loading' | 'error' | 'empty';
    message?: string;
    actionLabel?: string;
    onAction?: () => void;
    testID?: string;
};

export function ListStateView({kind, message, actionLabel, onAction, testID}: Props) {
    const {theme} = useUnistyles();
    const variantStyles = styles.useVariants({kind});

    return (
        <View style={styles.root} testID={testID} accessibilityLiveRegion={kind === 'error' ? 'polite' : undefined}>
            {kind === 'loading' ? <ActivityIndicator color={theme.textSecondary} /> : null}
            {message ? <Text style={variantStyles.message}>{message}</Text> : null}
            {actionLabel && onAction ? (
                <Button mode="text" tone={kind === 'error' ? 'danger' : 'primary'} onPress={onAction} testID={testID ? `${testID}-action` : undefined}>
                    {actionLabel}
                </Button>
            ) : null}
        </View>
    );
}
