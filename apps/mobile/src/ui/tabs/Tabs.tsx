/**
 * 页内分段标签：选中为浮起的 surface 胶囊，未选中为次级文字色，整行底部 1px 分隔。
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
        <View style={[styles.row, {borderBottomColor: tokens.border}]}>
            {options.map(option => {
                const selected = option.value === value;
                return (
                    <Pressable
                        key={option.value}
                        onPress={() => onChange(option.value)}
                        style={[styles.tab, selected && {backgroundColor: tokens.surface, borderRadius: tokens.radiusFull}]}
                        accessibilityRole="tab"
                        accessibilityState={{selected}}
                        testID={testIDPrefix != null ? `${testIDPrefix}-${option.value}` : undefined}
                    >
                        <Text style={[styles.label, {color: selected ? tokens.text : tokens.textSecondary}]}>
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
        flexDirection: 'row',
        alignItems: 'center',
        height: 40,
        borderBottomWidth: 1,
    },
    tab: {
        height: 32,
        justifyContent: 'center',
        paddingHorizontal: 14,
    },
    label: {fontSize: 13},
});
