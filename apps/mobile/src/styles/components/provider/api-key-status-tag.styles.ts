/**
 * 服务商 API Key 连接状态徽标样式（exp/unistyles 迁入 src/styles）。
 * 底色 = 状态色 10% alpha（Scheme.withAlpha 原口径）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {Scheme} from '@/ui/theme/scheme';

export const apiKeyStatusTagStyles = StyleSheet.create(theme => ({
    tag: (connected: boolean) => ({
        flexShrink: 0,
        alignSelf: 'center',
        paddingHorizontal: theme.spaceSm,
        paddingVertical: 3,
        borderRadius: theme.radiusFull,
        backgroundColor: Scheme.withAlpha(connected ? theme.success : theme.textSecondary, 0.1),
    }),
    tagText: (connected: boolean) => ({fontSize: theme.fontSm, fontWeight: '600', color: connected ? theme.success : theme.text}),
}));
