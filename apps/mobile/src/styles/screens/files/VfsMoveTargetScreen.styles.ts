/**
 * 批量移动目标目录选择页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {screenFill} from '@/styles/shared/layout.styles';

export const vfsMoveTargetStyles = StyleSheet.create(theme => ({
    root: {...screenFill(theme)},
    // 与技能文件页 / 全部文件页同款：路径卡片的左右留白与上下留白。
    pathWrap: {paddingHorizontal: 5, paddingTop: 6},
}));
