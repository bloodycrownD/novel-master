/**
 * Pill segmented control.
 * 颜色走 unistyles 主题（styles/ui/segmented-control/SegmentedControl.styles）。
 */
import React from 'react';
import {Pressable, Text, View} from 'react-native';
import {segmentedControlStyles as styles} from '@/styles/ui/segmented-control/SegmentedControl.styles';

export type SegmentOption<T extends string> = {
    value: T;
    label: string;
    testID?: string;
};

type Props<T extends string> = {
    options: readonly SegmentOption<T>[];
    value: T;
    onChange: (value: T) => void;
};

export function SegmentedControl<T extends string>({
    options,
    value,
    onChange,
}: Props<T>) {
    return (
        <View style={styles.row}>
            {options.map(option => {
                const active = option.value === value;
                return (
                    <Pressable
                        key={option.value}
                        testID={option.testID}
                        onPress={() => onChange(option.value)}
                        style={active ? [styles.segment, styles.segmentActive()] : styles.segment}
                    >
                        <Text style={styles.label(active)}>
                            {option.label}
                        </Text>
                    </Pressable>
                );
            })}
        </View>
    );
}
