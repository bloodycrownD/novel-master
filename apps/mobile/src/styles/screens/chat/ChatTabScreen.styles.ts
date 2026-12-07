/**
 * 聊天页宿主样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const chatTabStyles = StyleSheet.create(theme => ({
    root: {flex: 1, backgroundColor: theme.background},
    fill: {flex: 1, minHeight: 0},
    hidden: {display: 'none'},
    placeholder: {flex: 1, justifyContent: 'center', alignItems: 'center'},
    placeholderText: {color: theme.textSecondary},
}));
