/**
 * 取色面板：拖动中节流回调预览色，手势结束立即回调最终色。
 * reanimated-color-picker 的 onChange / onComplete 只收 worklet，所以这里只用 JS 回调。
 */
import React, {useCallback, useEffect, useRef} from 'react';
import {StyleSheet} from 'react-native';
import ColorPicker, {HueSlider, Panel5} from 'reanimated-color-picker';

const PREVIEW_THROTTLE_MS = 80;

type Props = {
    /** 只在挂载时读一次；取色器不跟随外部值回写，避免拖动中把手柄拉回去。 */
    initialColor: string;
    onPreview: (hex: string) => void;
    onComplete: (hex: string) => void;
};

export function SeedColorPanel({initialColor, onPreview, onComplete}: Props) {
    const lastRun = useRef(0);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const onPreviewRef = useRef(onPreview);
    const onCompleteRef = useRef(onComplete);
    useEffect(() => {
        onPreviewRef.current = onPreview;
        onCompleteRef.current = onComplete;
    }, [onPreview, onComplete]);
    useEffect(() => () => {
        if (timer.current !== undefined) {
            clearTimeout(timer.current);
        }
    }, []);

    const preview = useCallback((hex: string) => {
        if (timer.current !== undefined) {
            clearTimeout(timer.current);
            timer.current = undefined;
        }
        const elapsed = Date.now() - lastRun.current;
        if (elapsed >= PREVIEW_THROTTLE_MS) {
            lastRun.current = Date.now();
            onPreviewRef.current(hex);
            return;
        }
        timer.current = setTimeout(() => {
            timer.current = undefined;
            lastRun.current = Date.now();
            onPreviewRef.current(hex);
        }, PREVIEW_THROTTLE_MS - elapsed);
    }, []);

    // 手势结束以最终色为准：先取消还没到点的尾随预览，否则它会在落盘之后把旧预览色写回去。
    const complete = useCallback((hex: string) => {
        if (timer.current !== undefined) {
            clearTimeout(timer.current);
            timer.current = undefined;
        }
        onCompleteRef.current(hex);
    }, []);

    return (
        <ColorPicker value={initialColor} onChangeJS={colors => preview(colors.hex)} onCompleteJS={colors => complete(colors.hex)} style={styles.picker}>
            <Panel5 style={styles.panel} />
            <HueSlider style={styles.hue} />
        </ColorPicker>
    );
}

const styles = StyleSheet.create({
    picker: {width: '100%', gap: 16},
    panel: {height: 220, borderRadius: 12},
    hue: {height: 40, borderRadius: 20},
});
