/**
 * 页内分段标签（滑动开关式）：整条是 surfaceVariant 底的胶囊槽，选中项底下有一枚 surface 色的
 * 圆角滑块，切换时滑块平移并伸缩到目标标签的位置（约 180ms），选中项文字加重为主文字色。
 */
import React, {useEffect, useRef, useState} from 'react';
import {Animated, Easing, Pressable, StyleSheet, Text, View} from 'react-native';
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

type Thumb = {x: Animated.Value; width: Animated.Value};

export function Tabs<T extends string>({options, value, onChange, testIDPrefix}: Props<T>) {
    const {tokens} = useTheme();
    const [layouts, setLayouts] = useState<Partial<Record<string, {x: number; width: number}>>>({});
    const thumb = useRef<Thumb>({x: new Animated.Value(0), width: new Animated.Value(0)}).current;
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
            thumb.x.setValue(target.x);
            thumb.width.setValue(target.width);
            return;
        }
        // 滑块动画动的是宽度而非 scaleX：scaleX 会压扁圆角；180ms 一次性胶囊切换，
        // JS 驱动的宽度动画代价可接受。
        const timing = {duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: false};
        Animated.parallel([Animated.timing(thumb.x, {...timing, toValue: target.x}), Animated.timing(thumb.width, {...timing, toValue: target.width})]).start();
    }, [target, thumb]);

    return (
        <View style={[styles.row, {backgroundColor: tokens.surfaceVariant, borderRadius: tokens.radiusFull}]}>
            {target ? (
                <Animated.View
                    pointerEvents="none"
                    style={[
                        styles.thumb,
                        {
                            backgroundColor: tokens.surface,
                            borderRadius: tokens.radiusFull,
                            shadowColor: tokens.text,
                            borderColor: tokens.border,
                            transform: [{translateX: thumb.x}],
                            width: thumb.width,
                        },
                    ]}
                />
            ) : null}
            {options.map(option => {
                const selected = option.value === value;
                return (
                    <Pressable
                        key={option.value}
                        onPress={() => onChange(option.value)}
                        onLayout={event => {
                            const {x, width} = event.nativeEvent.layout;
                            setLayouts(prev => (prev[option.value]?.x === x && prev[option.value]?.width === width ? prev : {...prev, [option.value]: {x, width}}));
                        }}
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
        padding: 4,
    },
    thumb: {
        position: 'absolute',
        top: 4,
        bottom: 4,
        borderWidth: 1,
        elevation: 1,
        shadowOffset: {width: 0, height: 1},
        shadowOpacity: 0.12,
        shadowRadius: 2,
    },
    tab: {
        height: 32,
        justifyContent: 'center',
        paddingHorizontal: 14,
    },
    label: {fontSize: 14},
    labelSelected: {fontWeight: '600'},
});
