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
        marginVertical: 8,
    },
    errorBar: {
        borderWidth: 1,
        borderRadius: 8,
        paddingHorizontal: 12,
        paddingVertical: 10,
    },
    empty: {
        padding: 20,
        gap: 8,
        alignItems: 'center',
    },
    emptyText: {
        fontSize: 13,
        lineHeight: 20,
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
        borderRadius: 12,
        paddingHorizontal: 14,
        paddingVertical: 12,
        gap: 4,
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
        gap: 4,
    },
    reqRowHead: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        gap: 12,
    },
    reqRowDetail: {
        fontSize: 12,
        lineHeight: 17,
    },
    reqPager: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        flexWrap: 'wrap',
        gap: 8,
        marginTop: 8,
    },
    reqPagerBtn: {
        borderWidth: 1,
        borderRadius: 8,
        paddingHorizontal: 10,
        paddingVertical: 5,
    },
    reqPageNum: {
        minWidth: 30,
        minHeight: 28,
        borderWidth: 1,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 4,
    },
    reqPageGap: {
        fontSize: 12,
        lineHeight: 18,
    },
    tileLabel: {
        fontSize: 12,
        lineHeight: 16,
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
    },
    pieSideDetailLine: {
        fontSize: 12,
        lineHeight: 18,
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
    pieLegendDot: {
        width: 10,
        height: 10,
        borderRadius: 2,
    },
    pieLegendLabel: {
        flexShrink: 1,
        fontSize: 13,
    },
    /* 图例常驻百分比列：固定最小宽右对齐，长 label 截断也顶不掉它 */
    pieLegendPercent: {
        minWidth: 40,
        textAlign: 'right',
        fontSize: 13,
    },
    dayDetailSummary: {
        fontSize: 12,
        marginBottom: 8,
    },
    /* 长按详情固定行：图下方常驻展示，不用浮层（规避手势冲突） */
    inspectRow: {
        marginTop: 6,
    },
    inspectText: {
        fontSize: 12,
        lineHeight: 18,
    },
    backdrop: {
        flex: 1,
        justifyContent: 'flex-end',
        // 底部选择面板的遮罩沿用原固定值（主题没有同值的 scrim token，换 token 会改变观感）。
        backgroundColor: 'rgba(0, 0, 0, 0.4)',
    },
    pickerSheet: {
        maxHeight: 420,
        borderTopLeftRadius: 16,
        borderTopRightRadius: 16,
        paddingTop: 16,
        paddingBottom: 8,
    },
    // 选项列表区：在 maxHeight 内占据剩余空间并可滚动；paddingBottom 移到
    // 列表内容上，避免列表滚到底时被面板底部 padding 挡住最后一项。
    pickerList: {
        flexGrow: 1,
    },
    pickerListContent: {
        paddingBottom: 24,
    },
    pickerTitle: {
        fontSize: 16,
        fontWeight: '600',
        textAlign: 'center',
        marginBottom: 8,
    },
    pickerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 20,
        paddingVertical: 14,
        borderBottomWidth: StyleSheet.hairlineWidth,
        gap: 8,
    },
}));
