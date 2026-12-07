/**
 * Agent 流式生成计时条样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const chatStreamMetricsBarStyles = StyleSheet.create(theme => ({
    bar: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 16,
        paddingVertical: 6,
        backgroundColor: theme.bgSecondary,
    },
    pressed: {opacity: 0.5},
    badge: {
        fontSize: 12,
        lineHeight: 17,
        fontWeight: '600',
        color: theme.danger,
    },
    line: {
        flex: 1,
        fontSize: 12,
        lineHeight: 17,
        color: theme.textSecondary,
    },
}));
