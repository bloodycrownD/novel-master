/**
 * 汇总页签指标小卡的颜色补样：布局样式继续复用 components/usage-stats/styles
 * 的共享 RN StyleSheet（两种写法共存样本），本文件只装随主题变的颜色；
 * 指标值颜色按 tone（success / default）分叉用动态函数实参。
 * exp/unistyles：颜色全部来自 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const summaryTabStyles = StyleSheet.create(theme => ({
    tile: {backgroundColor: theme.bgSecondary},
    tileLabel: {color: theme.textSecondary},
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖
    // 追踪靠它），内联进渲染会失去主题响应。
    tileValue: (tone: 'default' | 'success') => ({color: tone === 'success' ? theme.success : theme.text}),
}));
