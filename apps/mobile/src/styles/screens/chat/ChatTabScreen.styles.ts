/**
 * 聊天页宿主样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {fill, screenFill, fillMinHeight, centerFill} from '@/styles/shared/layout.styles';

export const chatTabStyles = StyleSheet.create(theme => ({
    root: {...screenFill(theme)},
    fill: {...fillMinHeight(theme)},
    hidden: {display: 'none'},
    placeholder: {...centerFill(theme)},
    placeholderText: {color: theme.textSecondary},
}));
