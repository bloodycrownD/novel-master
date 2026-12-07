/**
 * 智能排序规则列表页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const smartSortRulesStyles = StyleSheet.create(theme => ({
    // 卡片之间的间距由 ListCard 自带（底部 8）；这里只给列表与顶栏、两侧的留白。
    list: {paddingTop: theme.spaceSm},
    // 普通态行尾：启停开关 + 行菜单按钮并排。
    rowMeta: {flexDirection: 'row', alignItems: 'center', gap: theme.spaceSm},
}));
