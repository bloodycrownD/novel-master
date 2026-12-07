/**
 * 项目工作区分支宿主样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {fill, fillMinHeight} from '@/styles/shared/layout.styles';

export const workspacePanelStyles = StyleSheet.create(theme => ({
    fill: {...fillMinHeight(theme)},
}));
