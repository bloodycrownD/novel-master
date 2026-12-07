/**
 * 筛选栏的颜色补样：布局样式继续复用 components/usage-stats/styles 的
 * 共享 RN StyleSheet（两种写法共存样本），本文件只装随主题变的颜色；
 * 模型选择弹层选中行的选中底色用动态函数实参。
 * exp/unistyles：颜色全部来自 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const statsFilterBarStyles = StyleSheet.create(theme => ({
    pickerSheet: {backgroundColor: theme.surface},
    pickerTitle: {color: theme.text},
    // 选中态动态函数实参（行内逐条判断，不适合组件级 variants）。
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖
    // 追踪靠它），内联进渲染会失去主题响应。
    pickerRow: (selected: boolean) => ({borderBottomColor: theme.border, backgroundColor: selected ? theme.bgSecondary : undefined}),
    pickerRowLabel: {color: theme.text},
    pickerRowSelected: {color: theme.primary},
}));
