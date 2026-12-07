/** 确认框（AppDialog）内容排版：消息文案与按钮行。 */
import {StyleSheet} from 'react-native-unistyles';

export const confirmDialogStyles = StyleSheet.create(theme => ({
    message: {fontSize: theme.fontLg, lineHeight: 21, color: theme.textSecondary},
    actions: {flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: theme.spaceXs, marginTop: 18},
    actionsTight: {marginTop: theme.spaceXs},
}));
