/** 表单页骨架样式：屏根主题底与键盘裁切窗口（纯布局）。 */
import {StyleSheet} from 'react-native-unistyles';

export const screenFormLayoutStyles = StyleSheet.create(theme => ({
    root: {flex: 1, backgroundColor: theme.background},
    scroll: {paddingTop: 16, paddingBottom: 24},
    keyboardClip: {flex: 1, minHeight: 0, overflow: 'hidden'},
    keyboardLiftBody: {flex: 1, minHeight: 0},
}));
