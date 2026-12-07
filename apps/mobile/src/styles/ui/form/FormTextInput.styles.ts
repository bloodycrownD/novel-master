/** 表单输入框样式：hairline 边、圆角 12（主题无对应档位）、灰底；禁用灰态 0.55。 */
import {StyleSheet} from 'react-native-unistyles';

export const formTextInputStyles = StyleSheet.create(theme => ({
    input: {
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 12,
        paddingHorizontal: 14,
        paddingVertical: 12,
        fontSize: 16,
        color: theme.text,
        backgroundColor: theme.bgSecondary,
        borderColor: theme.borderLight,
    },
    multiline: {minHeight: 88, textAlignVertical: 'top'},
    disabled: {opacity: 0.55},
}));
