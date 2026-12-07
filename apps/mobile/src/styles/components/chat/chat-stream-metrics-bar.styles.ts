/**
 * Agent 流式生成计时条样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const chatStreamMetricsBarStyles = StyleSheet.create(theme => ({
    bar: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spaceSm,
        paddingHorizontal: theme.spaceLg,
        paddingVertical: 6,
        backgroundColor: theme.bgSecondary,
    },
    pressed: {opacity: 0.5},
    badge: {
        fontSize: theme.fontSm,
        lineHeight: 17,
        fontWeight: '600',
        color: theme.danger,
    },
    line: {
        flex: 1,
        fontSize: theme.fontSm,
        lineHeight: 17,
        color: theme.textSecondary,
    },
}));
