import React from 'react';
import {StyleSheet, View} from 'react-native';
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
        <View style={styles.box} accessible accessibilityRole="checkbox" accessibilityLabel={accessibilityLabel} accessibilityState={{checked, disabled}}>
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

const styles = StyleSheet.create({
    // 与 IconButton 同为 40 的方块：放进列表行尾替换菜单按钮时行高不变。
    box: {width: 40, height: 40, alignItems: 'center', justifyContent: 'center'},
});
