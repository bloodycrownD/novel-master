/** 表单页骨架样式：屏根主题底与键盘裁切窗口（纯布局）。 */
import {StyleSheet} from 'react-native-unistyles';
import {fill, screenFill, fillMinHeight} from '@/styles/shared/layout.styles';

export const screenFormLayoutStyles = StyleSheet.create(theme => ({
    root: {...screenFill(theme)},
    scroll: {paddingTop: theme.spaceLg, paddingBottom: theme.spaceXxl},
    keyboardClip: {flex: 1, minHeight: 0, overflow: 'hidden'},
    keyboardLiftBody: {...fillMinHeight(theme)},
}));
