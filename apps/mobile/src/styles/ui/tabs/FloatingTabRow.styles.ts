/** 页内页签行样式：左页签右动作位（纯布局）。 */
import {StyleSheet} from 'react-native-unistyles';

export const floatingTabRowStyles = StyleSheet.create(theme => ({
    // 页签在左、动作位贴右；没有动作位时页签保持左对齐（宽度随内容，不拉伸）。
    row: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
    action: {flexShrink: 0},
}));
