/**
 * 图表页签的颜色补样：布局样式继续复用 components/usage-stats/styles 的
 * 共享 RN StyleSheet（两种写法共存样本），本文件只装随主题变的颜色。
 * exp/unistyles：颜色全部来自 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const detailTabStyles = StyleSheet.create(theme => ({
    inspectText: {color: theme.textSecondary},
    dayDetailSummary: {color: theme.textSecondary},
}));
