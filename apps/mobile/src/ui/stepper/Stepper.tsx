/**
 * 数字步进器：surfaceVariant 底的胶囊槽里「− 数字 +」三段，+/− 是主题色字体图标。
 * 点按一步；按住 500ms 后每 80ms 连发（setTimeout 链），松手或卸载即停。
 * step / decimals / unit：步长、显示小数位、数字后缀单位（「16K」）。
 * repeat：false 时点一下只走一步、不排连发定时器——「点了就生效」的偏好行关掉连发，
 * 每点一次落盘一次，连点由 usePreferenceCommit 排队（最后一次为准，不会跳值）；
 * 草稿表单保留连发。
 * disabled：整槽变淡、不收触摸（pointerEvents）且 startHold 直接返回。
 */
import React, {useCallback, useEffect, useRef} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {Icon} from 'react-native-paper';
import {useTheme} from '@/ui/theme/ThemeContext';

type Props = {
    value: number;
    onChange: (value: number) => void;
    /** 下界，默认 0。 */
    min?: number;
    /** 上界，默认 1000（目录规则头/尾数量的上限）。 */
    max?: number;
    /** 步长，默认 1。 */
    step?: number;
    /** 显示的小数位，默认 0；钳制后的值也按它归一（去掉浮点尾数）。 */
    decimals?: number;
    /** 接在数字后的单位，如 K、%。 */
    unit?: string;
    /** 按住是否连发，默认 true。 */
    repeat?: boolean;
    /** 禁用：整槽变淡、不响应点按。 */
    disabled?: boolean;
    /** 容器 testID；加减按钮为 `${testID}-dec` / `${testID}-inc`。 */
    testID?: string;
    /** 步进器与加减按钮的朗读文本（纯图标按钮必须有 label）。 */
    accessibilityLabel: string;
};

const HOLD_DELAY_MS = 500;
const REPEAT_INTERVAL_MS = 80;

export function Stepper({value, onChange, min = 0, max = 1000, testID, accessibilityLabel, step = 1, decimals = 0, unit, repeat = true, disabled = false}: Props) {
    const {tokens} = useTheme();
    // 连发期间上一轮 setState 可能还没 re-render，累加走 ref 才不丢步；外部改值（表单重置）同步回来。
    const currentRef = useRef(value);
    const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => {
        currentRef.current = value;
    }, [value]);

    const stopHold = useCallback(() => {
        if (holdTimer.current !== null) {
            clearTimeout(holdTimer.current);
            holdTimer.current = null;
        }
    }, []);

    // 卸载时清掉连发定时器（hooks 规则：cleanup 只能挂在顶层 effect 上）。
    useEffect(() => stopHold, [stopHold]);

    const stepBy = useCallback(
        (delta: number) => {
            const clamped = Math.min(max, Math.max(min, currentRef.current + delta * step));
            const next = Number(clamped.toFixed(decimals));
            if (next === currentRef.current) {
                return;
            }
            currentRef.current = next;
            onChange(next);
        },
        [min, max, step, decimals, onChange],
    );

    const startHold = useCallback(
        (delta: number) => {
            if (disabled) return;
            stopHold();
            stepBy(delta);
            if (!repeat) {
                return;
            }
            // setTimeout 链：首跳等 HOLD_DELAY_MS，之后每 REPEAT_INTERVAL_MS 一步；
            // 具名函数表达式自续（tick 只被自己引用），不另立单调用 helper。
            holdTimer.current = setTimeout(function tick() {
                stepBy(delta);
                holdTimer.current = setTimeout(tick, REPEAT_INTERVAL_MS);
            }, HOLD_DELAY_MS);
        },
        [stepBy, stopHold, repeat, disabled],
    );

    return (
        <View pointerEvents={disabled ? 'none' : undefined} style={[styles.slot, {backgroundColor: tokens.surfaceVariant, borderRadius: tokens.radiusFull}, disabled && styles.slotDisabled]} testID={testID}>
            <Pressable
                testID={testID != null ? `${testID}-dec` : undefined}
                accessibilityRole="button"
                accessibilityLabel={accessibilityLabel}
                accessibilityState={{disabled}}
                onPressIn={() => startHold(-1)}
                onPressOut={stopHold}
                style={styles.button}
                hitSlop={6}
            >
                <Icon source="minus" size={20} color={tokens.primary} />
            </Pressable>
            <Text style={[styles.count, {color: tokens.text}]}>{value.toFixed(decimals)}{unit}</Text>
            <Pressable
                testID={testID != null ? `${testID}-inc` : undefined}
                accessibilityRole="button"
                accessibilityLabel={accessibilityLabel}
                accessibilityState={{disabled}}
                onPressIn={() => startHold(1)}
                onPressOut={stopHold}
                style={styles.button}
                hitSlop={6}
            >
                <Icon source="plus" size={20} color={tokens.primary} />
            </Pressable>
        </View>
    );
}

const styles = StyleSheet.create({
    slot: {
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        height: 38,
        paddingVertical: 1,
    },
    slotDisabled: {opacity: 0.45},
    button: {
        width: 36,
        height: 36,
        borderRadius: 18,
        alignItems: 'center',
        justifyContent: 'center',
    },
    count: {
        minWidth: 44,
        textAlign: 'center',
        fontSize: 15,
        fontWeight: '600',
        fontVariant: ['tabular-nums'],
    },
});
