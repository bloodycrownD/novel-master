/**
 * 主题色取色页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const themePickerStyles = StyleSheet.create(theme => ({
    value: {fontSize: 15, textAlign: 'center', marginBottom: 16, fontVariant: ['tabular-nums'], color: theme.textSecondary},
}));
