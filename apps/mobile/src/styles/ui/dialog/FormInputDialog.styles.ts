/** 多字段输入弹窗排版：字段标签（次级灰）与「可选」灰字、按钮行。 */
import {StyleSheet} from 'react-native-unistyles';

export const formInputDialogStyles = StyleSheet.create(theme => ({
    fieldRow: {marginTop: 14},
    labelRow: {flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6, paddingHorizontal: 2},
    label: {fontSize: 12, color: theme.textSecondary},
    optional: {fontSize: 12, color: theme.textTertiary},
    actions: {flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: 14},
}));
