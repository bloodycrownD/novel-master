/**
 * 我的页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {fill} from '@/styles/shared/layout.styles';

export const profileTabStyles = StyleSheet.create(theme => ({
    root: {...fill(theme)},
}));
