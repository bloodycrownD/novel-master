/**
 * Themed single- or multi-line text input for form cards.
 * 颜色走 unistyles 主题；TextInput 的 placeholderTextColor 是 props（非样式），
 * 经 useUnistyles 取主题值。
 */
import React from 'react';
import {TextInput, type TextInputProps} from 'react-native';
import {useUnistyles} from 'react-native-unistyles';
import {formTextInputStyles as styles} from '@/styles/ui/form/FormTextInput.styles';

type Props = TextInputProps & {
    multiline?: boolean;
    /** 禁用态：不可输入并灰显（只读详情整表禁用用）。 */
    disabled?: boolean;
};

export function FormTextInput({
    style,
    multiline,
    disabled,
    editable,
    ...rest
}: Props) {
    const {theme} = useUnistyles();
    return (
        <TextInput
            style={[
                styles.input,
                multiline ? styles.multiline : null,
                disabled ? styles.disabled : null,
                style,
            ]}
            placeholderTextColor={theme.textSecondary}
            multiline={multiline}
            editable={disabled ? false : editable}
            {...rest}
        />
    );
}
