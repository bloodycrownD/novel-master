/**
 * 对话面板样式（exp/unistyles 迁入 src/styles）。
 * 对话面容器 `flex: 1, minHeight: 0` 给对话面一个确定高度；其内转录 webview
 * 自身的 fill 吃满余高，原生 dock 以自然高度贴底（composer-native Step 5 起
 * 两层都是 RN 兄弟节点，布局当帧生效）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const chatConversationPanelStyles = StyleSheet.create(theme => ({
    subviewFill: {flex: 1, minHeight: 0},
    panelHidden: {display: 'none'},
    chatPanel: {flex: 1, backgroundColor: 'transparent'},
    transcriptHost: {flex: 1, minHeight: 0},
    flexFill: {flex: 1},
    placeholder: {flex: 1, justifyContent: 'center', alignItems: 'center'},
    placeholderText: {color: theme.textSecondary},
}));
