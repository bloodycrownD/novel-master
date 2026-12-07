/**
 * 全部文件页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const globalTemplateStyles = StyleSheet.create(theme => ({
    root: {flex: 1, backgroundColor: theme.background},
    pathWrap: {paddingHorizontal: 5, paddingTop: 6},
}));
