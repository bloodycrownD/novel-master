import React from 'react';
import {View} from 'react-native';
import {Checkbox as PaperCheckbox} from 'react-native-paper';
import {useTheme} from '@/ui/theme/ThemeContext';

type Props = {
    checked: boolean;
    onToggle: () => void;
    /** 复选框自身没有可见文字，朗读只能靠它。 */
    accessibilityLabel: string;
    disabled?: boolean;
    testID?: string;
};

export function BatchCheckbox({checked, onToggle, accessibilityLabel, disabled = false, testID}: Props) {
    const {tokens} = useTheme();

    return (
        <View accessible accessibilityRole="checkbox" accessibilityLabel={accessibilityLabel} accessibilityState={{checked, disabled}}>
            <PaperCheckbox
                status={checked ? 'checked' : 'unchecked'}
                onPress={onToggle}
                disabled={disabled}
                testID={testID}
                color={tokens.primary}
                uncheckedColor={tokens.textSecondary}
            />
        </View>
    );
}
