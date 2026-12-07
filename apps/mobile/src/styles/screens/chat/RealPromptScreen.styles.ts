/**
 * 真实提示词预览页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {fill, screenFill} from '@/styles/shared/layout.styles';

export const realPromptStyles = StyleSheet.create(theme => ({
    root: {...screenFill(theme)},
    loader: {marginTop: 32},
    error: {padding: theme.spaceLg, fontSize: theme.fontLg, color: theme.danger},
    list: {...fill(theme)},
    content: {padding: theme.spaceLg, paddingBottom: 32},
    emptyText: {color: theme.textSecondary},
}));
