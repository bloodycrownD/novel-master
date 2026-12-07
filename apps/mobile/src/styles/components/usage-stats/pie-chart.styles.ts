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
        gap: theme.spaceLg,
        alignSelf: 'stretch',
    },
    pieSideDetail: {
        flex: 1,
        gap: 2,
    },
    pieSideDetailLabel: {
        fontSize: theme.fontMd,
        lineHeight: 19,
        fontWeight: '600',
        marginBottom: theme.spaceXs,
        color: theme.primary,
    },
    pieSideDetailLine: {
        fontSize: theme.fontSm,
        lineHeight: theme.lineHeightSm,
        color: theme.textSecondary,
    },
    pieLegend: {
        marginTop: theme.spaceSm,
        gap: theme.spaceXs,
        alignSelf: 'stretch',
    },
    pieLegendItem: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spaceSm,
        paddingVertical: theme.spaceXs,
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
        fontSize: theme.fontMd,
        color: selected ? theme.primary : theme.text,
    }),
    /* 图例常驻百分比列：固定最小宽右对齐，长 label 截断也顶不掉它 */
    pieLegendPercent: {
        minWidth: 40,
        textAlign: 'right',
        fontSize: theme.fontMd,
        color: theme.textTertiary,
    },
}));
