import React from 'react';
import {View} from 'react-native';
import {Checkbox as PaperCheckbox} from 'react-native-paper';
import {useUnistyles} from 'react-native-unistyles';
import {batchCheckboxStyles as styles} from '@/styles/ui/batch/BatchCheckbox.styles';

type Props = {
    checked: boolean;
    onToggle: () => void;
    /** 复选框自身没有可见文字，朗读只能靠它。 */
    accessibilityLabel: string;
    disabled?: boolean;
    testID?: string;
};

export function BatchCheckbox({checked, onToggle, accessibilityLabel, disabled = false, testID}: Props) {
    const {theme} = useUnistyles();

    return (
        <View style={styles.box} accessible accessibilityRole="checkbox" accessibilityLabel={accessibilityLabel} accessibilityState={{checked, disabled}}>
            <PaperCheckbox
                status={checked ? 'checked' : 'unchecked'}
                onPress={onToggle}
                disabled={disabled}
                testID={testID}
                color={theme.primary}
                uncheckedColor={theme.primary}
            />
        </View>
    );
}
