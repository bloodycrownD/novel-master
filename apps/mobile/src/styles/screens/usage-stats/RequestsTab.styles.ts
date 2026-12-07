/**
 * 流水页签的颜色补样：布局样式继续复用 components/usage-stats/styles 的
 * 共享 RN StyleSheet（两种写法共存样本），本文件只装随主题变的颜色；
 * 当前页码选中态用动态函数实参。
 * exp/unistyles：颜色全部来自 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const requestsTabStyles = StyleSheet.create(theme => ({
    rowLine: {borderBottomColor: theme.borderLight},
    rowTime: {color: theme.text},
    rowMeta: {color: theme.textSecondary, flexShrink: 1},
    rowDetail: {color: theme.textSecondary},
    pagerButton: {borderColor: theme.borderLight},
    pagerLabel: {color: theme.primary},
    pageGap: {color: theme.textTertiary},
    // 当前页码选中态：动态函数实参（行内逐条判断，不适合组件级 variants）。
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖
    // 追踪靠它），内联进渲染会失去主题响应。
    pageNum: (current: boolean) => ({backgroundColor: current ? theme.selection : undefined, borderColor: current ? theme.primary : theme.borderLight}),
    // nm-style: keep-local — 同上：unistyles 动态函数不能内联出样式表。
    pageNumLabel: (current: boolean) => ({color: current ? theme.primary : theme.textSecondary, fontWeight: current ? '600' : '400'}),
}));
