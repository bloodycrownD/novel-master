/**
 * 智能体编辑页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {screenFill} from '@/styles/shared/layout.styles';

export const agentEditorStyles = StyleSheet.create(theme => ({
    root: {...screenFill(theme)},
    missingText: {color: theme.textSecondary, padding: theme.spaceLg},
}));
