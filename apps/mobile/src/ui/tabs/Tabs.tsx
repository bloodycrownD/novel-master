/**
 * 页内分段标签：整条是 surfaceVariant 底的胶囊槽，选中项文字加重为主文字色，未选中为次级文字色。
 */
import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {useTheme} from '@/ui/theme/ThemeContext';

type TabOption<T extends string> = {
    value: T;
    label: string;
};

type Props<T extends string> = {
    options: ReadonlyArray<TabOption<T>>;
    value: T;
    onChange: (value: T) => void;
    testIDPrefix?: string;
};

export function Tabs<T extends string>({options, value, onChange, testIDPrefix}: Props<T>) {
    const {tokens} = useTheme();
    return (
        <View style={[styles.row, {backgroundColor: tokens.surfaceVariant, borderRadius: tokens.radiusFull}]}>
            {options.map(option => {
                const selected = option.value === value;
                return (
                    <Pressable
                        key={option.value}
                        onPress={() => onChange(option.value)}
                        style={styles.tab}
                        accessibilityRole="tab"
                        accessibilityState={{selected}}
                        testID={testIDPrefix != null ? `${testIDPrefix}-${option.value}` : undefined}
                    >
                        <Text style={[styles.label, {color: selected ? tokens.text : tokens.textSecondary}, selected && styles.labelSelected]}>
                            {option.label}
                        </Text>
                    </Pressable>
                );
            })}
        </View>
    );
}

const styles = StyleSheet.create({
    row: {
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        height: 40,
    },
    tab: {
        height: 40,
        justifyContent: 'center',
        paddingHorizontal: 14,
    },
    label: {fontSize: 14},
    labelSelected: {fontWeight: '600'},
});
