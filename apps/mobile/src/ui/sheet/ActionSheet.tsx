/**
 * 底部菜单：RN Modal + reanimated 从底部滑出，选项用 paper TouchableRipple。
 * visible 变 false 后先播退场动画，播完才卸载 Modal。
 */
import React, {useEffect, useState} from 'react';
import {Modal, Pressable, StyleSheet, useWindowDimensions, View} from 'react-native';
import Animated, {runOnJS, useAnimatedStyle, useSharedValue, withTiming} from 'react-native-reanimated';
import {Text, TouchableRipple} from 'react-native-paper';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {coreT} from '@/i18n/core';
import {useTheme} from '@/ui/theme/ThemeContext';

const TIMING = {duration: 220};
const SCRIM_OPACITY = 0.55;

export type SheetItem = {
    readonly label: string;
    readonly action: string;
    readonly danger?: boolean;
    /** 置灰不可点。 */
    readonly disabled?: boolean;
};

type Props = {
    visible: boolean;
    title?: string;
    items: SheetItem[];
    onSelect: (action: string) => void;
    onClose: () => void;
    testID?: string;
};

// nm-style: keep-public — spec Step 5 的 ui 通用件（底部菜单）：页面迁移到它时接线，
// 当前只有渲染单测消费；删除等于放弃 spec 已定的底部菜单封装。
export function ActionSheet({visible, title, items, onSelect, onClose, testID}: Props) {
    const {tokens} = useTheme();
    const insets = useSafeAreaInsets();
    const window = useWindowDimensions();
    const [mounted, setMounted] = useState(visible);
    const progress = useSharedValue(0);
    const windowHeight = window.height;

    useEffect(() => {
        if (visible) {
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
    }, [visible, progress]);

    const panelMotion = useAnimatedStyle(() => {
        'worklet';
        return {transform: [{translateY: (1 - progress.value) * windowHeight}]};
    });
    const scrimMotion = useAnimatedStyle(() => {
        'worklet';
        return {opacity: progress.value * SCRIM_OPACITY};
    });

    if (!mounted) {
        return null;
    }

    return (
        <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={onClose} testID={testID}>
            <Animated.View style={[styles.scrim, scrimMotion]}>
                <Pressable style={styles.fill} onPress={onClose} accessibilityRole="button" accessibilityLabel={coreT({key: 'ui.common.close'})} />
            </Animated.View>
            <Animated.View style={[styles.container, panelMotion]}>
                <View style={[styles.sheet, {backgroundColor: tokens.surfaceElevated, paddingBottom: Math.max(insets.bottom, 8)}]}>
                    {title ? (
                        <Text variant="titleMedium" style={[styles.title, styles.padX, {color: tokens.textSecondary}]}>
                            {title}
                        </Text>
                    ) : null}
                    {items.map(item => {
                        // 置灰用三级文字、危险项用提示色，其余正文色。
                        let itemColor = tokens.text;
                        if (item.disabled) {
                            itemColor = tokens.textTertiary;
                        } else if (item.danger) {
                            itemColor = tokens.danger;
                        }
                        return (
                            <TouchableRipple
                                key={item.action}
                                style={[styles.item, styles.padX, {borderTopColor: tokens.borderLight}]}
                                disabled={item.disabled}
                                accessibilityRole="button"
                                accessibilityLabel={item.label}
                                onPress={() => {
                                    onClose();
                                    onSelect(item.action);
                                }}
                            >
                                <Text variant="bodyLarge" style={{color: itemColor}} numberOfLines={1}>
                                    {item.label}
                                </Text>
                            </TouchableRipple>
                        );
                    })}
                    <TouchableRipple
                        style={[styles.item, styles.padX, styles.cancel, {borderTopColor: tokens.borderLight}]}
                        accessibilityRole="button"
                        onPress={onClose}
                    >
                        <Text variant="bodyLarge" style={{color: tokens.primary}} numberOfLines={1}>
                            {coreT({key: 'ui.common.cancel'})}
                        </Text>
                    </TouchableRipple>
                </View>
            </Animated.View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    // 遮罩底色只有写死黑色一种取法：token 里没有 scrim 角色，text 在深色下是浅色不能代替。
    scrim: {
        ...StyleSheet.absoluteFill,
        backgroundColor: '#000000',
    },
    fill: {
        flex: 1,
    },
    // 整屏容器整体上移：面板高度不用量测也不会首帧闪现在终位。
    container: {
        flex: 1,
        justifyContent: 'flex-end',
    },
    sheet: {
        borderTopLeftRadius: 28,
        borderTopRightRadius: 28,
        overflow: 'hidden',
    },
    padX: {
        paddingHorizontal: 24,
    },
    title: {
        paddingTop: 20,
        paddingBottom: 8,
    },
    item: {
        paddingVertical: 16,
        borderTopWidth: StyleSheet.hairlineWidth,
    },
    cancel: {
        marginTop: 8,
    },
});
