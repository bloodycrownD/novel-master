/**
 * Agent 选择弹窗行样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const agentPickerModalStyles = StyleSheet.create(theme => ({
    rowLabel: {color: theme.text, flex: 1},
    rowSelected: {color: theme.primary},
}));
