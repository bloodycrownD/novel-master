/**
 * 全部文件页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {screenFill} from '@/styles/shared/layout.styles';

export const globalTemplateStyles = StyleSheet.create(theme => ({
    root: {...screenFill(theme)},
    pathWrap: {paddingHorizontal: 5, paddingTop: 6},
}));
