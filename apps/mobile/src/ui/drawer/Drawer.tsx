/**
 * 侧滑容器：RN Modal + 两层 GestureHandlerRootView（根部一层、Modal 内一层）+
 * reanimated 进度。open 变 false 后先播退场动画，播完才卸载 Modal。
 */
import React, {useEffect, useMemo, useState, type ReactNode} from 'react';
import {Modal, Pressable, StyleSheet, useWindowDimensions, type StyleProp, type ViewStyle} from 'react-native';
import Animated, {runOnJS, useAnimatedStyle, useSharedValue, withTiming} from 'react-native-reanimated';
import {Gesture, GestureDetector, GestureHandlerRootView} from 'react-native-gesture-handler';
import {coreT} from '@/i18n/core';
import {useTheme} from '@/ui/theme/ThemeContext';

const TIMING = {duration: 250};
const PANEL_WIDTH_RATIO = 0.88;
const PANEL_MAX_WIDTH = 320;
/** 拖过面板宽度的这个比例、或松手速度超过这个值，就关闭。 */
const CLOSE_DISTANCE_RATIO = 0.3;
const CLOSE_VELOCITY = 600;
const SCRIM_OPACITY = 0.5;

type Props = {
    open: boolean;
    onClose: () => void;
    side?: 'left' | 'right';
    panelStyle?: StyleProp<ViewStyle>;
    testID?: string;
    children: ReactNode;
};

export function Drawer({open, onClose, side = 'left', panelStyle, testID, children}: Props) {
    const {tokens} = useTheme();
    const window = useWindowDimensions();
    const [mounted, setMounted] = useState(open);
    const progress = useSharedValue(0);
    const panelWidth = Math.min(window.width * PANEL_WIDTH_RATIO, PANEL_MAX_WIDTH);
    const dir = side === 'left' ? -1 : 1;

    useEffect(() => {
        if (open) {
            setMounted(true);
            progress.value = withTiming(1, TIMING);
            return;
        }
        progress.value = withTiming(0, TIMING, finished => {
            'worklet';
            if (finished) {
                runOnJS(setMounted)(false);
            }
        });
    }, [open, progress]);

    // 面板只认「朝屏幕外侧」的拖动；手势对象必须 useMemo，否则每次渲染都重新挂接。
    const pan = useMemo(
        () =>
            Gesture.Pan()
                .activeOffsetX(dir * 8)
                .onUpdate(e => {
                    'worklet';
                    const moved = 1 - (dir * e.translationX) / panelWidth;
                    progress.value = Math.min(1, Math.max(0, moved));
                })
                .onEnd(e => {
                    'worklet';
                    const shouldClose = dir * e.translationX > panelWidth * CLOSE_DISTANCE_RATIO || dir * e.velocityX > CLOSE_VELOCITY;
                    progress.value = withTiming(shouldClose ? 0 : 1, TIMING, finished => {
                        'worklet';
                        if (finished && shouldClose) {
                            runOnJS(onClose)();
                        }
                    });
                }),
        [dir, panelWidth, progress, onClose],
    );

    const panelMotion = useAnimatedStyle(() => {
        'worklet';
        return {transform: [{translateX: (1 - progress.value) * dir * panelWidth}]};
    });
    const scrimMotion = useAnimatedStyle(() => {
        'worklet';
        return {opacity: progress.value * SCRIM_OPACITY};
    });

    if (!mounted) {
        return null;
    }

    // 不开 statusBarTranslucent：弹层窗口从状态栏下方开始，面板内容才不会压进状态栏（Modal 内量不到状态栏高度）。
    return (
        <Modal visible transparent animationType="none" onRequestClose={onClose} testID={testID}>
            <GestureHandlerRootView style={[styles.root, dir === 1 && styles.end]}>
                <Animated.View style={[styles.scrim, scrimMotion]}>
                    <Pressable style={styles.fill} onPress={onClose} accessibilityRole="button" accessibilityLabel={coreT({key: 'ui.common.close'})} />
                </Animated.View>
                <GestureDetector gesture={pan}>
                    <Animated.View style={[styles.panel, {width: panelWidth, backgroundColor: tokens.surfaceElevated}, panelMotion, panelStyle]}>{children}</Animated.View>
                </GestureDetector>
            </GestureHandlerRootView>
        </Modal>
    );
}

const styles = StyleSheet.create({
    root: {
        flex: 1,
        flexDirection: 'row',
    },
    end: {
        justifyContent: 'flex-end',
    },
    // 遮罩底色只有写死黑色一种取法：token 里没有 scrim 角色，text 在深色下是浅色不能代替。
    scrim: {
        ...StyleSheet.absoluteFill,
        backgroundColor: '#000000',
    },
    fill: {
        flex: 1,
    },
    panel: {
        height: '100%',
    },
});
