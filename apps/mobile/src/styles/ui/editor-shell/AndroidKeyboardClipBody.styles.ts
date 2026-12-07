/** Android 键盘裁切容器样式（纯布局；键盘高度是 reanimated 动画值，留在组件内联）。 */
import {StyleSheet} from 'react-native-unistyles';

export const androidKeyboardClipBodyStyles = StyleSheet.create(theme => ({
    keyboardClip: {flex: 1, minHeight: 0, overflow: 'hidden'},
    keyboardLiftBody: {flex: 1, minHeight: 0},
}));
