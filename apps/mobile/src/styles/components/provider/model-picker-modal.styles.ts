/**
 * 模型选择弹窗行样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const modelPickerModalStyles = StyleSheet.create(theme => ({
    rowText: {flex: 1, gap: 2},
    rowLabel: {color: theme.text},
    rowSubtitle: {fontSize: 12, color: theme.textSecondary},
    rowSelected: {color: theme.primary},
}));
