/**
 * react-native-gesture-handler 在 Jest 下的替身（jest.config.js 的 moduleNameMapper 指到这里）。
 *
 * 真包的 GestureDetector 渲染时要走 reanimated 的 useEvent，仓库的 reanimated 桩没有它。
 * 这里只提供 src 里用到的三个导出：GestureHandlerRootView 与 GestureDetector 都是普通 View，
 * Gesture.Pan() 建出来的回调记在 panCallbacks 里，测试可以手动触发 onUpdate / onEnd 验手势逻辑。
 * src 里新增用到别的手势建造器（Tap、LongPress 等）时在这里补同形的建造器。
 */
import React, {type ReactNode} from 'react';
import {StyleSheet, View} from 'react-native';

type GestureEvent = {translationX: number; velocityX: number};

type PanCallbacks = {
    onUpdate?: (e: GestureEvent) => void;
    onEnd?: (e: GestureEvent) => void;
};

export const panCallbacks: PanCallbacks[] = [];

export function GestureHandlerRootView({children}: {children?: ReactNode}) {
    return <View style={styles.root}>{children}</View>;
}

export function GestureDetector({children}: {children?: ReactNode}) {
    return <View>{children}</View>;
}

export const Gesture = {
    Pan() {
        const callbacks: PanCallbacks = {};
        panCallbacks.push(callbacks);
        const self = {
            activeOffsetX() {
                return self;
            },
            onUpdate(fn: (e: GestureEvent) => void) {
                callbacks.onUpdate = fn;
                return self;
            },
            onEnd(fn: (e: GestureEvent) => void) {
                callbacks.onEnd = fn;
                return self;
            },
        };
        return self;
    },
};

const styles = StyleSheet.create({
    root: {
        flex: 1,
    },
});
