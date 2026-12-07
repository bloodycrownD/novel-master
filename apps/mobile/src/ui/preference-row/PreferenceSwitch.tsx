/**
 * 偏好行右侧的开关（只被 PreferenceSwitchRow 用）：46×28 轨道 + 22 滑块，拨动时滑块 180ms 平移。
 * value 是「当前显示值」（乐观更新期间先行），onChange 只上抛。滑块位移动画值留在组件内联。
 */
import React, {useEffect} from 'react';
import {Pressable} from 'react-native';
import Reanimated, {useAnimatedStyle, useSharedValue, withTiming} from 'react-native-reanimated';
import {preferenceSwitchStyles as styles} from '@/styles/ui/preference-row/PreferenceSwitch.styles';

type Props = {
    value: boolean;
    onChange: (next: boolean) => void;
    disabled?: boolean;
    accessibilityLabel: string;
    testID?: string;
};

const TRAVEL = 18;

export function PreferenceSwitch({value, onChange, disabled = false, accessibilityLabel, testID}: Props) {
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
            style={[styles.track(value), disabled && styles.disabled]}
        >
            <Reanimated.View
                style={[
                    styles.thumb,
                    thumbStyle,
                ]}
            />
        </Pressable>
    );
}
