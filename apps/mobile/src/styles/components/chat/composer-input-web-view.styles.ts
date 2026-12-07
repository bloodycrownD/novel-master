/**
 * Composer 输入框 WebView 宿主容器样式（exp/unistyles 迁入 src/styles）。
 * WebView 自身背景透明：底色由 RN 容器给（web 侧 html/body 亦不上色）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {fill, fillMinHeight} from '@/styles/shared/layout.styles';

export const composerInputWebViewStyles = StyleSheet.create(theme => ({
    fill: {...fillMinHeight(theme)},
    webview: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'transparent',
    },
}));
