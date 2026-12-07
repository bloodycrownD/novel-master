/**
 * 技能表单页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const skillFormStyles = StyleSheet.create(theme => ({
    fill: {flex: 1, backgroundColor: theme.background},
    // 顶栏动作位容器：AppHeader 的 actionSlot 无 flexDirection，两颗按钮自己排 row。
    headerActions: {flexDirection: 'row', alignItems: 'center'},
}));
