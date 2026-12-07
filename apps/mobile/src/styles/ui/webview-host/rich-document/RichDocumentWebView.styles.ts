/** 富文档预览 WebView 宿主样式（布局 + 白闪防线主题底，见组件内注释）。 */
import {StyleSheet} from 'react-native-unistyles';

export const richDocumentWebViewStyles = StyleSheet.create(theme => ({
    fill: {flex: 1, minHeight: 0},
    // 白屏防线（暗色白闪 A）：Android WebView 画面层露的是控件自己的原生底色（默认白），
    // 底色挂 WebView 本体的 style 上，露的也是主题色、与周围融合（不挂外层 wrapper View）。
    webview: {flex: 1, minHeight: 0, backgroundColor: theme.background},
    // E 遮罩（白闪 C′+E）：冷挂载到 web ready 期间盖主题色，通杀任何残余首帧白。
    flashCover: {
        ...StyleSheet.absoluteFill,
        backgroundColor: theme.background,
    },
}));
