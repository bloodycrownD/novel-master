/**
 * 技能详情页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {screenFill} from '../../shared/layout.styles';

export const skillDetailStyles = StyleSheet.create(theme => ({
    root: {...screenFill(theme)},
    fill: {flex: 1},
    center: {justifyContent: 'center'},
    // 与「全部文件」页（GlobalTemplateScreen）同款：路径卡片的左右留白与上下留白。
    pathWrap: {paddingHorizontal: 5, paddingTop: 6},
}));
