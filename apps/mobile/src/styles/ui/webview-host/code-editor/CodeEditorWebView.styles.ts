/** 代码编辑器 WebView 宿主样式（纯布局；WebView 底色主题化，见组件内白闪防线注释）。 */
import {StyleSheet} from 'react-native-unistyles';

export const codeEditorWebViewStyles = StyleSheet.create(theme => ({
    fill: {flex: 1, minHeight: 0},
    // 白屏防线（暗色白闪 A）：Android WebView 画面层露的是控件自己的原生底色（默认白），
    // 底色挂 WebView 本体的 style 上，露的也是主题色、与周围融合（不挂外层 wrapper View）。
    webview: {flex: 1, minHeight: 0, backgroundColor: theme.background},
}));
