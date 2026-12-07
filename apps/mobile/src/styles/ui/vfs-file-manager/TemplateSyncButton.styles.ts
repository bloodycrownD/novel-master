/** 模板同步工具栏按钮样式（纯布局）。 */
import {StyleSheet} from 'react-native-unistyles';
import {squareIconButton} from '@/styles/shared/control.styles';

export const templateSyncButtonStyles = StyleSheet.create(theme => ({
    iconBtn: {...squareIconButton(theme)},
}));
