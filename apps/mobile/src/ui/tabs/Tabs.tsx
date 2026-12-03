/**
 * 页内分段标签（滑动开关式）：整条是 surfaceVariant 底的胶囊槽，选中项底下有一枚主题色实底的
 * 圆角滑块（白字），切换时滑块平移并伸缩到目标标签的位置（约 180ms）；未选中项文字淡灰。
 */
import React, {useEffect, useRef, useState, type ReactNode} from 'react';
import {Platform, Pressable, StyleSheet, Text, View} from 'react-native';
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
    /**
     * inline（默认）：贴在页面里的浅槽胶囊，宽度随内容（表单里的分段用）。
     * card：浮窗卡片——白底、细边、投影，宽度随内容（页面顶部的分段开关）。
     * dock：同 card 的卡片外观，但通栏、各项平分宽度、上下 48 高（底部主导航）。
     */
    variant?: 'inline' | 'card' | 'dock';
    /** 每项文字前面的图标；选中 / 未选中由调用方按 selected 自己配色。 */
    renderIcon?: (value: T, selected: boolean) => ReactNode;
};

export function Tabs<T extends string>({options, value, onChange, testIDPrefix, disabled = false, compact = false, variant = 'inline', renderIcon}: Props<T>) {
    const {tokens} = useTheme();
    const dock = variant === 'dock';
    const floating = variant !== 'inline';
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
        <View pointerEvents={disabled ? 'none' : 'auto'} style={[styles.row, floating && styles.rowFloating, dock && styles.rowDock, disabled ? styles.rowDisabled : null, {backgroundColor: floating ? tokens.tabBarBackground : tokens.surfaceVariant, borderRadius: tokens.radiusFull, borderColor: floating ? tokens.borderLight : undefined}]}>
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
                        style={[styles.tab, dock && styles.tabDock, compact && styles.tabCompact]}
                        accessibilityRole="tab"
                        accessibilityState={{selected, disabled}}
                        testID={testIDPrefix != null ? `${testIDPrefix}-${option.value}` : undefined}
                    >
                        {renderIcon?.(option.value, selected)}
                        <Text style={[styles.label, compact && styles.labelCompact, {color: selected ? tokens.alwaysWhite : tokens.textSecondary}]}>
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
    rowFloating: {
        borderWidth: StyleSheet.hairlineWidth,
        ...Platform.select({
            android: {elevation: 2},
            ios: {shadowColor: 'black', shadowOffset: {width: 0, height: 4}, shadowOpacity: 0.06, shadowRadius: 12},
        }),
    },
    rowDock: {
        alignSelf: 'stretch',
        height: 48,
        marginHorizontal: 16,
    },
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
    tabDock: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    tabCompact: {paddingHorizontal: 10},
    label: {fontSize: 14},
    labelCompact: {fontSize: 13},
});
