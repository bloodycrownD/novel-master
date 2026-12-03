/**
 * 页内分段标签（滑动开关式）：整条是 surfaceVariant 底的胶囊槽，选中项底下有一枚主题色实底的
 * 圆角滑块（白字），切换时滑块平移并伸缩到目标标签的位置（约 180ms）；未选中项文字淡灰。
 */
import React, {useEffect, useRef, useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import Reanimated, {Easing, useAnimatedStyle, useSharedValue, withTiming} from 'react-native-reanimated';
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
    /** 禁用：整体变淡、不可点、不响应切换（批量态下占位，不消失）。 */
    disabled?: boolean;
    /** 紧凑档：字号 13、左右 padding 10，窄行里 4 项分段放得下；默认外观不变。 */
    compact?: boolean;
};

export function Tabs<T extends string>({options, value, onChange, testIDPrefix, disabled = false, compact = false}: Props<T>) {
    const {tokens} = useTheme();
    const [layouts, setLayouts] = useState<Partial<Record<string, {x: number; width: number}>>>({});
    // 滑块的位移和宽度走 Reanimated（UI 线程）：切换 tab 的同一时刻 JS 线程在整页重渲染，
    // 用 JS 驱动的动画会被堵住半截再跳过去。
    const thumbX = useSharedValue(0);
    const thumbWidth = useSharedValue(0);
    // 第一次量到落点时直接就位，不从 0 宽度「长」出来；之后的落点变化才做滑动动画。
    const placed = useRef(false);
    // 滑块落点：目标标签已量到才有，没量到为 null（不渲染滑块）。
    const target = layouts[value] ?? null;

    useEffect(() => {
        if (!target) {
            return;
        }
        if (!placed.current) {
            placed.current = true;
            thumbX.value = target.x;
            thumbWidth.value = target.width;
            return;
        }
        // 动宽度而非 scaleX：scaleX 会压扁圆角。
        const timing = {duration: 180, easing: Easing.out(Easing.cubic)};
        thumbX.value = withTiming(target.x, timing);
        thumbWidth.value = withTiming(target.width, timing);
    }, [target, thumbX, thumbWidth]);
    const thumbStyle = useAnimatedStyle(() => ({transform: [{translateX: thumbX.value}], width: thumbWidth.value}));

    return (
        <View pointerEvents={disabled ? 'none' : 'auto'} style={[styles.row, disabled ? styles.rowDisabled : null, {backgroundColor: tokens.surfaceVariant, borderRadius: tokens.radiusFull}]}>
            {target ? (
                <Reanimated.View
                    pointerEvents="none"
                    style={[
                        styles.thumb,
                        {
                            backgroundColor: tokens.primary,
                            borderRadius: tokens.radiusFull,
                        },
                        thumbStyle,
                    ]}
                />
            ) : null}
            {options.map(option => {
                const selected = option.value === value;
                return (
                    <Pressable
                        key={option.value}
                            onPress={() => onChange(option.value)}
                            disabled={disabled}
                        onLayout={event => {
                            const {x, width} = event.nativeEvent.layout;
                            setLayouts(prev => (prev[option.value]?.x === x && prev[option.value]?.width === width ? prev : {...prev, [option.value]: {x, width}}));
                        }}
                        style={compact ? [styles.tab, styles.tabCompact] : styles.tab}
                        accessibilityRole="tab"
                        accessibilityState={{selected, disabled}}
                        testID={testIDPrefix != null ? `${testIDPrefix}-${option.value}` : undefined}
                    >
                        <Text style={[styles.label, compact ? styles.labelCompact : null, {color: selected ? tokens.alwaysWhite : tokens.textSecondary}]}>
                            {option.label}
                        </Text>
                    </Pressable>
                );
            })}
        </View>
    );
}

const styles = StyleSheet.create({
    rowDisabled: {opacity: 0.5},
    row: {
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        height: 40,
        padding: 4,
    },
    thumb: {
        position: 'absolute',
        top: 4,
        bottom: 4,
    },
    tab: {
        height: 32,
        justifyContent: 'center',
        paddingHorizontal: 14,
    },
    tabCompact: {paddingHorizontal: 10},
    label: {fontSize: 14},
    labelCompact: {fontSize: 13},
});
