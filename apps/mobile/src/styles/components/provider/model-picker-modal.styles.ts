/**
 * 模型选择弹窗行样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {caption} from '@/styles/shared/text.styles';

export const modelPickerModalStyles = StyleSheet.create(theme => ({
    rowText: {flex: 1, gap: 2},
    rowLabel: {color: theme.text},
    // 行副标题与 FileEditor / FileHistory 等同款（shared 预设 caption）。
    rowSubtitle: {...caption(theme)},
    rowSelected: {color: theme.primary},
}));
