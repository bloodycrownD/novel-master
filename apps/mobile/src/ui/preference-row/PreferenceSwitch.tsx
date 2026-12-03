/**
 * 偏好行右侧的开关（只被 PreferenceSwitchRow 用）：46×28 轨道 + 22 滑块，拨动时滑块 180ms 平移。
 * value 是「当前显示值」（乐观更新期间先行），onChange 只上抛。
 */
import React, {useEffect} from 'react';
import {Platform, Pressable, StyleSheet} from 'react-native';
import Reanimated, {useAnimatedStyle, useSharedValue, withTiming} from 'react-native-reanimated';
import {useTheme} from '@/ui/theme/ThemeContext';

type Props = {
    value: boolean;
    onChange: (next: boolean) => void;
    disabled?: boolean;
    accessibilityLabel: string;
    testID?: string;
};

const TRAVEL = 18;

export function PreferenceSwitch({value, onChange, disabled = false, accessibilityLabel, testID}: Props) {
    const {tokens} = useTheme();
    const offset = useSharedValue(value ? TRAVEL : 0);
    useEffect(() => {
        offset.value = withTiming(value ? TRAVEL : 0, {duration: 180});
    }, [value, offset]);
    const thumbStyle = useAnimatedStyle(() => ({transform: [{translateX: offset.value}]}));

    return (
        <Pressable
            testID={testID}
            role="switch"
            accessibilityLabel={accessibilityLabel}
            accessibilityState={{checked: value, disabled}}
            onPress={disabled ? undefined : () => onChange(!value)}
            hitSlop={10}
            style={[styles.track, {backgroundColor: value ? tokens.primary : tokens.borderLight, borderRadius: tokens.radiusFull}, disabled && styles.disabled]}
        >
            <Reanimated.View
                style={[
                    styles.thumb,
                    {backgroundColor: tokens.alwaysWhite, borderRadius: tokens.radiusFull},
                    Platform.select({
                        ios: {shadowColor: tokens.text, shadowOpacity: 0.25, shadowRadius: 3, shadowOffset: {width: 0, height: 1}},
                        android: {elevation: 2},
                    }),
                    thumbStyle,
                ]}
            />
        </Pressable>
    );
}

const styles = StyleSheet.create({
    track: {width: 46, height: 28, justifyContent: 'center', padding: 3},
    thumb: {width: 22, height: 22},
    disabled: {opacity: 0.45},
});
