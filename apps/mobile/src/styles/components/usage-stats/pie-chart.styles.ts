/**
 * 服务商×模型用量占比饼图样式（exp/unistyles 迁入 src/styles）。
 * 扇区/图例点选色由调用方经 tokens 色板运行时计算，经动态函数传入。
 */
import {StyleSheet} from 'react-native-unistyles';

export const pieChartStyles = StyleSheet.create(theme => ({
    pieWrap: {
        alignItems: 'center',
        backgroundColor: theme.surface,
    },
    pieMainRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 16,
        alignSelf: 'stretch',
    },
    pieSideDetail: {
        flex: 1,
        gap: 2,
    },
    pieSideDetailLabel: {
        fontSize: 13,
        lineHeight: 19,
        fontWeight: '600',
        marginBottom: 4,
        color: theme.primary,
    },
    pieSideDetailLine: {
        fontSize: 12,
        lineHeight: 18,
        color: theme.textSecondary,
    },
    pieLegend: {
        marginTop: 8,
        gap: 4,
        alignSelf: 'stretch',
    },
    pieLegendItem: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingVertical: 4,
    },
    /** 图例点色（扇区色板运行时计算）与图例行选中态。
     * nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它），内联进渲染会失去主题响应。 */
    pieLegendDot: (color: string) => ({
        width: 10,
        height: 10,
        borderRadius: 2,
        backgroundColor: color,
    }),
    /** 图例行文字：选中主色、常态正文色。
     * nm-style: keep-local — 同上：unistyles 动态函数不能内联出样式表。 */
    pieLegendLabel: (selected: boolean) => ({
        flexShrink: 1,
        fontSize: 13,
        color: selected ? theme.primary : theme.text,
    }),
    /* 图例常驻百分比列：固定最小宽右对齐，长 label 截断也顶不掉它 */
    pieLegendPercent: {
        minWidth: 40,
        textAlign: 'right',
        fontSize: 13,
        color: theme.textTertiary,
    },
}));
