/** 只读状态卡样式：指标块（bgSecondary 底）、指标值色档（default/warning/success）、notice 条两档。 */
import {StyleSheet} from 'react-native-unistyles';

export const preferenceMetricCardStyles = StyleSheet.create(theme => ({
    metricRow: {flexDirection: 'row', gap: 10},
    metric: {flex: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, gap: 4, backgroundColor: theme.bgSecondary},
    metricLabel: {fontSize: 12, lineHeight: 16, color: theme.textSecondary},
    // 指标值随 tone 分叉（在 map 里逐项渲染，走动态函数而非 useVariants）。
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它）。
    metricValue: (tone: 'default' | 'warning' | 'success') => {
        const color = {default: theme.text, warning: theme.warning, success: theme.success}[tone];
        return {fontSize: 22, lineHeight: 28, fontWeight: '700', fontVariant: ['tabular-nums'], color};
    },
    message: {fontSize: 14, lineHeight: 20, color: theme.textSecondary},
    notice: {
        marginTop: 2,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 10,
        fontSize: 13,
        lineHeight: 18,
        variants: {
            tone: {
                muted: {color: theme.textSecondary, backgroundColor: theme.bgSecondary},
                warning: {color: theme.warning, backgroundColor: theme.warningMuted},
            },
        },
    },
}));
