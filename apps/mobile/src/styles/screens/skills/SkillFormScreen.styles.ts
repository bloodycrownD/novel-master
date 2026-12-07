/**
 * 技能表单页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {screenFill} from '../../shared/layout.styles';

export const skillFormStyles = StyleSheet.create(theme => ({
    fill: {...screenFill(theme)},
    // 顶栏动作位容器：AppHeader 的 actionSlot 无 flexDirection，两颗按钮自己排 row。
    headerActions: {flexDirection: 'row', alignItems: 'center'},
}));
