/**
 * 堆叠柱状图样式：布局定值 + 主题色（primary 输入段 / textSecondary 输出段与图例 /
 * borderLight 网格线 / textTertiary 刻度值）。绘图区高度常量随样式文件走（柱高与
 * 网格线的数学都按它算）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {fill} from '@/styles/shared/layout.styles';
import {caption} from '@/styles/shared/text.styles';

/** 图表绘图区高度（px），柱高在此范围内归一化，网格线/刻度值也按它对齐。 */
export const CHART_HEIGHT = 140;

export const stackedBarsStyles = StyleSheet.create(theme => ({
    legendRow: {
        flexDirection: 'row',
        gap: 14,
        marginBottom: theme.spaceSm,
    },
    legendItem: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
    },
    legendDotPrimary: {
        width: 8,
        height: 8,
        borderRadius: 2,
        backgroundColor: theme.primary,
    },
    legendDotSecondary: {
        width: 8,
        height: 8,
        borderRadius: 2,
        backgroundColor: theme.textSecondary,
    },
    legendLabel: {...caption(theme)},
    barsRow: {
        flexDirection: 'row',
        gap: 6,
        alignItems: 'flex-end',
        // 柱总宽小于容器（minWidth: containerWidth）时水平居中，修贴左根因；
        // 超宽时内容宽大于 minWidth，justifyContent 不生效，横向滚动原样保留。
        justifyContent: 'center',
    },
    chartRow: {
        flexDirection: 'row',
        alignItems: 'flex-start',
    },
    chartScroll: {...fill(theme)},
    chartBody: {
        height: CHART_HEIGHT,
        justifyContent: 'flex-end',
    },
    gridLayer: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height: CHART_HEIGHT,
    },
    gridLine: {
        position: 'absolute',
        left: 0,
        right: 0,
        borderTopWidth: 1,
        borderTopColor: theme.borderLight,
    },
    gridLabelColumn: {
        width: 36,
        height: CHART_HEIGHT,
        marginLeft: theme.spaceXs,
    },
    // top / translateY 是三档刻度的定位实参（max 顶 / max÷2 中 / 0 基线）；top 收百分比模板字面量。
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它）。
    gridLabel: (top: `${number}%`, translateY: number) => ({position: 'absolute', left: 0, right: 0, fontSize: 10, textAlign: 'right', top, transform: [{translateY}], color: theme.textTertiary}),
    barCol: {
        alignItems: 'center',
        gap: theme.spaceXs,
    },
    bar: {
        borderTopLeftRadius: 3,
        borderTopRightRadius: 3,
    },
    barPrimary: {
        flex: 1,
        backgroundColor: theme.primary,
    },
    barSecondary: {
        backgroundColor: theme.textSecondary,
    },
    // 选中柱的标签取主题 primary，其余淡灰。
    // nm-style: keep-local — 同上：unistyles 动态函数不能内联出样式表。
    barLabel: (selected: boolean) => ({fontSize: theme.fontXs, color: selected ? theme.primary : theme.textSecondary}),
}));
