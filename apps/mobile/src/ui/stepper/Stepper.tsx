/**
 * 数字步进器：surfaceVariant 底的胶囊槽里「− 数字 +」三段，+/− 是主题色字体图标。
 * 点按一步；按住 500ms 后每 80ms 连发（setTimeout 链），松手或卸载即停。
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
    /** 容器 testID；加减按钮为 `${testID}-dec` / `${testID}-inc`。 */
    testID?: string;
    /** 步进器与加减按钮的朗读文本（纯图标按钮必须有 label）。 */
    accessibilityLabel: string;
};

const HOLD_DELAY_MS = 500;
const REPEAT_INTERVAL_MS = 80;

export function Stepper({value, onChange, min = 0, max = 1000, testID, accessibilityLabel}: Props) {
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
            const next = Math.min(max, Math.max(min, currentRef.current + delta));
            if (next === currentRef.current) {
                return;
            }
            currentRef.current = next;
            onChange(next);
        },
        [min, max, onChange],
    );

    const startHold = useCallback(
        (delta: number) => {
            stopHold();
            stepBy(delta);
            // setTimeout 链：首跳等 HOLD_DELAY_MS，之后每 REPEAT_INTERVAL_MS 一步；
            // 具名函数表达式自续（tick 只被自己引用），不另立单调用 helper。
            holdTimer.current = setTimeout(function tick() {
                stepBy(delta);
                holdTimer.current = setTimeout(tick, REPEAT_INTERVAL_MS);
            }, HOLD_DELAY_MS);
        },
        [stepBy, stopHold],
    );

    return (
        <View style={[styles.slot, {backgroundColor: tokens.surfaceVariant, borderRadius: tokens.radiusFull}]} testID={testID}>
            <Pressable
                testID={testID != null ? `${testID}-dec` : undefined}
                accessibilityRole="button"
                accessibilityLabel={accessibilityLabel}
                onPressIn={() => startHold(-1)}
                onPressOut={stopHold}
                style={styles.button}
                hitSlop={6}
            >
                <Icon source="minus" size={20} color={tokens.primary} />
            </Pressable>
            <Text style={[styles.count, {color: tokens.text}]}>{value}</Text>
            <Pressable
                testID={testID != null ? `${testID}-inc` : undefined}
                accessibilityRole="button"
                accessibilityLabel={accessibilityLabel}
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
        fontSize: 16,
        fontWeight: '600',
        fontVariant: ['tabular-nums'],
    },
});
