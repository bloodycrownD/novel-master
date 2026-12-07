/**
 * 真实提示词预览页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const realPromptStyles = StyleSheet.create(theme => ({
    root: {flex: 1, backgroundColor: theme.background},
    loader: {marginTop: 32},
    error: {padding: 16, fontSize: 14, color: theme.danger},
    list: {flex: 1},
    content: {padding: 16, paddingBottom: 32},
    emptyText: {color: theme.textSecondary},
}));
