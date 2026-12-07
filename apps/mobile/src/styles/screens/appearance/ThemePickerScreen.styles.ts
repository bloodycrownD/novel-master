/**
 * 主题色取色页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const themePickerStyles = StyleSheet.create(theme => ({
    value: {fontSize: theme.fontXl, textAlign: 'center', marginBottom: theme.spaceLg, fontVariant: ['tabular-nums'], color: theme.textSecondary},
}));
