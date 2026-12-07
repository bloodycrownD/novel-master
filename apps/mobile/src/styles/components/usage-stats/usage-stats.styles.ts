import {StyleSheet} from 'react-native-unistyles';

/**
 * 数据统计页共享样式（screens/C-4 拆分自主文件；exp/unistyles 迁入 src/styles）。
 * 页签子组件与主屏共用一份 StyleSheet，避免多份拷贝漂移。
 * 卡片外壳、标题与内边距由 SettingsCard 提供，这里只管卡片内部与页面级条块。
 * 颜色全部取 unistyles 主题（ThemeProvider 喂值）。
 */
export const styles = StyleSheet.create(theme => ({
    tabRow: {
        marginTop: 14,
    },
    rangeRow: {
        paddingVertical: 10,
        paddingHorizontal: 10,
    },
    loader: {
        marginVertical: theme.spaceSm,
    },
    errorBar: {
        borderWidth: 1,
        borderRadius: theme.radiusSm,
        paddingHorizontal: theme.spaceMd,
        paddingVertical: 10,
    },
    empty: {
        padding: theme.spaceXl,
        gap: theme.spaceSm,
        alignItems: 'center',
    },
    emptyText: {
        fontSize: theme.fontMd,
        lineHeight: theme.lineHeightMd,
        textAlign: 'center',
    },
    summaryGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 10,
    },
    tile: {
        flexGrow: 1,
        flexBasis: '47%',
        borderRadius: theme.radiusMd,
        paddingHorizontal: 14,
        paddingVertical: theme.spaceMd,
        gap: theme.spaceXs,
    },
    tileThird: {
        flexBasis: '31%',
    },
    tileThirdRow: {
        marginTop: 10,
    },
    reqRow: {
        paddingVertical: 10,
        borderBottomWidth: StyleSheet.hairlineWidth,
        gap: theme.spaceXs,
    },
    reqRowHead: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        gap: theme.spaceMd,
    },
    reqRowDetail: {
        fontSize: theme.fontSm,
        lineHeight: 17,
    },
    reqPager: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        flexWrap: 'wrap',
        gap: theme.spaceSm,
        marginTop: theme.spaceSm,
    },
    reqPagerBtn: {
        borderWidth: 1,
        borderRadius: theme.radiusSm,
        paddingHorizontal: 10,
        paddingVertical: 5,
    },
    reqPageNum: {
        minWidth: 30,
        minHeight: 28,
        borderWidth: 1,
        borderRadius: theme.radiusSm,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: theme.spaceXs,
    },
    reqPageGap: {
        fontSize: theme.fontSm,
        lineHeight: theme.lineHeightSm,
    },
    tileLabel: {
        fontSize: theme.fontSm,
        lineHeight: theme.lineHeightXs,
    },
    tileValue: {
        fontSize: 22,
        lineHeight: 28,
        fontWeight: '700',
        fontVariant: ['tabular-nums'],
    },
    /* 饼图（components/charts/PieChart）：卡片外壳由外层 SettingsCard 提供，
       这里只管扇区居中，详情行/图例在其下方 */
    pieWrap: {
        alignItems: 'center',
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
    },
    pieSideDetailLine: {
        fontSize: theme.fontSm,
        lineHeight: theme.lineHeightSm,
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
    pieLegendDot: {
        width: 10,
        height: 10,
        borderRadius: 2,
    },
    pieLegendLabel: {
        flexShrink: 1,
        fontSize: theme.fontMd,
    },
    /* 图例常驻百分比列：固定最小宽右对齐，长 label 截断也顶不掉它 */
    pieLegendPercent: {
        minWidth: 40,
        textAlign: 'right',
        fontSize: theme.fontMd,
    },
    dayDetailSummary: {
        fontSize: theme.fontSm,
        marginBottom: theme.spaceSm,
    },
    /* 长按详情固定行：图下方常驻展示，不用浮层（规避手势冲突） */
    inspectRow: {
        marginTop: 6,
    },
    inspectText: {
        fontSize: theme.fontSm,
        lineHeight: theme.lineHeightSm,
    },
    backdrop: {
        flex: 1,
        justifyContent: 'flex-end',
        // 底部选择面板的遮罩沿用原固定值（主题没有同值的 scrim token，换 token 会改变观感）。
        backgroundColor: 'rgba(0, 0, 0, 0.4)',
    },
    pickerSheet: {
        maxHeight: 420,
        borderTopLeftRadius: theme.radiusLg,
        borderTopRightRadius: theme.radiusLg,
        paddingTop: theme.spaceLg,
        paddingBottom: theme.spaceSm,
    },
    // 选项列表区：在 maxHeight 内占据剩余空间并可滚动；paddingBottom 移到
    // 列表内容上，避免列表滚到底时被面板底部 padding 挡住最后一项。
    pickerList: {
        flexGrow: 1,
    },
    pickerListContent: {
        paddingBottom: theme.spaceXxl,
    },
    pickerTitle: {
        fontSize: theme.fontXxl,
        fontWeight: '600',
        textAlign: 'center',
        marginBottom: theme.spaceSm,
    },
    pickerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: theme.spaceXl,
        paddingVertical: 14,
        borderBottomWidth: StyleSheet.hairlineWidth,
        gap: theme.spaceSm,
    },
}));
