/**
 * 智能体编辑页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const agentEditorStyles = StyleSheet.create(theme => ({
    root: {flex: 1, backgroundColor: theme.background},
    missingText: {color: theme.textSecondary, padding: 16},
}));
