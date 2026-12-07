/**
 * 转录 WebView 宿主样式（exp/unistyles 迁入 src/styles）。
 * webview 底色取主题 background：Android WebView 隐藏/复显空窗露的是控件原生
 * 底色（默认白），设主题背景后与周围融合（2026-10-01 白屏防线）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const chatConversationWebViewStyles = StyleSheet.create(theme => ({
    fill: {flex: 1, minHeight: 0, overflow: 'hidden'},
    hint: {marginTop: theme.spaceSm, fontSize: theme.fontMd, color: theme.textSecondary},
    retry: {marginTop: theme.spaceLg, fontSize: theme.fontXl, color: theme.primary},
    errorText: {color: theme.text},
    webview: {flex: 1, minHeight: 0, overflow: 'hidden', backgroundColor: theme.background},
}));
