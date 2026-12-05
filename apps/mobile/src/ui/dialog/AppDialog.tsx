/**
 * 居中弹窗卡片（风格稿 input-dialog 方案 1）：独立全屏窗口 + 半透明遮罩 + 居中的圆角卡片，
 * 卡片顶部是标题。确认框、输入框这类「问用户一句话」的弹窗都用它，不用组件库自带的 Dialog。
 * 进场：遮罩淡入（窗口的 fade），卡片从略低、略小、透明淡入到原位（200ms）。
 * 键盘：弹出 / 收起时底部留白跟着动画过渡，卡片平滑上移，不跳。
 * visible 为 false 时整个卸载。
 */
import React, {type ReactNode, useEffect, useRef} from 'react';
import {Animated, Easing, Keyboard, Platform, Pressable, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useTheme} from '@/ui/theme/ThemeContext';
import {DialogWindow} from './DialogWindow';

/** 卡片进场时长（与系统弹窗 fade 同量级，避免遮罩已经实了卡片才出现）。 */
const ENTER_MS = 200;
/** 键盘升降的过渡时长（对齐系统键盘动画）。 */
const KEYBOARD_MS = 220;

type Props = {
    visible: boolean;
    title: string;
    /** 标题同一行右侧的小动作（如输入弹窗的「粘贴」）；不传标题独占一行。 */
    titleExtra?: ReactNode;
    /** 点遮罩、按返回键的落点（通常与取消同源）。 */
    onDismiss: () => void;
    /** 卡片的 testID。 */
    testID?: string;
    children: ReactNode;
};

export function AppDialog({visible, title, titleExtra, onDismiss, testID, children}: Props) {
    const {tokens} = useTheme();
    const insets = useSafeAreaInsets();
    const progress = useRef(new Animated.Value(0)).current;
    // 底部留白 = 键盘高度，跟着键盘动画过渡。
    const keyboardPadding = useRef(new Animated.Value(0)).current;

    useEffect(() => {
        Animated.timing(progress, {toValue: 1, duration: ENTER_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true}).start();
        const animatePadding = (toValue: number) => Animated.timing(keyboardPadding, {toValue, duration: KEYBOARD_MS, easing: Easing.out(Easing.cubic), useNativeDriver: false}).start();
        const subscriptions = [
            // iOS 上键盘高度含 home 指示条那段安全区，窗口本身已经避开了，要扣掉。
            Keyboard.addListener('keyboardDidShow', event => animatePadding(Math.max(0, event.endCoordinates.height - (Platform.OS === 'ios' ? insets.bottom : 0)))),
            Keyboard.addListener('keyboardDidHide', () => animatePadding(0)),
        ];
        return () => {
            progress.stopAnimation(() => undefined);
            subscriptions.forEach(subscription => subscription.remove());
        };
    }, [insets.bottom, keyboardPadding, progress]);

    if (!visible) {
        return null;
    }

    return (
        <DialogWindow visible onRequestClose={onDismiss}>
            <Animated.View style={[styles.fill, {paddingBottom: keyboardPadding}]}>
                <Pressable style={[styles.fill, styles.scrim, {backgroundColor: tokens.scrimDialog}]} onPress={onDismiss} accessibilityRole="button" accessibilityLabel={title}>
                    <Animated.View
                        testID={testID}
                        style={[
                            styles.card,
                            {
                                backgroundColor: tokens.surfaceElevated,
                                borderRadius: tokens.dialogCornerRadius,
                                opacity: progress,
                                transform: [{translateY: progress.interpolate({inputRange: [0, 1], outputRange: [14, 0]})}, {scaleX: progress.interpolate({inputRange: [0, 1], outputRange: [0.94, 1]})}, {scaleY: progress.interpolate({inputRange: [0, 1], outputRange: [0.94, 1]})}],
                            },
                        ]}
                    >
                        <View style={styles.titleRow}>
                            <Text style={[styles.title, titleExtra ? styles.titleWithExtra : null, {color: tokens.text}]} accessibilityRole="header">
                                {title}
                            </Text>
                            {titleExtra}
                        </View>
                        {children}
                    </Animated.View>
                </Pressable>
            </Animated.View>
        </DialogWindow>
    );
}

const styles = StyleSheet.create({
    fill: {flex: 1},
    scrim: {alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28},
    card: {
        alignSelf: 'stretch',
        paddingVertical: 22,
        paddingHorizontal: 18,
        // 卡片宽度不超过 420，平板 / 横屏上不会拉成一长条。
        maxWidth: 420,
        width: '100%',
        ...Platform.select({
            android: {elevation: 12},
            ios: {shadowColor: 'black', shadowOffset: {width: 0, height: 12}, shadowOpacity: 0.2, shadowRadius: 32},
        }),
    },
    titleRow: {flexDirection: 'row', alignItems: 'center', marginBottom: 14},
    title: {fontSize: 17, fontWeight: '600'},
    titleWithExtra: {flex: 1},
});
