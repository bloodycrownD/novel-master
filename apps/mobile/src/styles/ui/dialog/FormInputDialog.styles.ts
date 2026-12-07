/** 多字段输入弹窗排版：字段标签（次级灰）与「可选」灰字、按钮行。 */
import {StyleSheet} from 'react-native-unistyles';
import {caption} from '@/styles/shared/text.styles';

export const formInputDialogStyles = StyleSheet.create(theme => ({
    fieldRow: {marginTop: 14},
    labelRow: {flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6, paddingHorizontal: 2},
    label: {...caption(theme)},
    optional: {fontSize: theme.fontSm, color: theme.textTertiary},
    actions: {flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: theme.spaceXs, marginTop: 14},
}));
