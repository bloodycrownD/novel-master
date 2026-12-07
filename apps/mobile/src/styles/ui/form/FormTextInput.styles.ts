/** 表单输入框样式：hairline 边、圆角走输入框语义档（fieldCornerRadius）、灰底；禁用灰态 0.55。 */
import {StyleSheet} from 'react-native-unistyles';

export const formTextInputStyles = StyleSheet.create(theme => ({
    input: {
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: theme.fieldCornerRadius,
        paddingHorizontal: 14,
        paddingVertical: theme.spaceMd,
        fontSize: theme.fontXxl,
        color: theme.text,
        backgroundColor: theme.bgSecondary,
        borderColor: theme.borderLight,
    },
    multiline: {minHeight: 88, textAlignVertical: 'top'},
    disabled: {opacity: 0.55},
}));
