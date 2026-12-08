/**
 * 底部菜单：RN Modal + reanimated 从底部滑出，选项用 paper TouchableRipple。
 * visible 变 false 后先播退场动画，播完才卸载 Modal。动画值（位移/遮罩透明度）留在组件内联。
 */
import React, {useEffect, useState} from 'react';
import {Modal, Pressable, useWindowDimensions, View} from 'react-native';
import Animated, {runOnJS, useAnimatedStyle, useSharedValue, withTiming} from 'react-native-reanimated';
import {Text, TouchableRipple} from 'react-native-paper';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {coreT} from '@/lib/infra/i18n/core';
import {actionSheetStyles as styles} from '@/styles/ui/sheet/ActionSheet.styles';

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
                <View style={[styles.sheet, {paddingBottom: Math.max(insets.bottom, 8)}]}>
                    {title ? (
                        <Text variant="titleMedium" style={[styles.title, styles.padX]}>
                            {title}
                        </Text>
                    ) : null}
                    {items.map(item => {
                        // 置灰用三级文字、危险项用提示色，其余正文色。
                        let itemColor: 'text' | 'disabled' | 'danger' = 'text';
                        if (item.disabled) {
                            itemColor = 'disabled';
                        } else if (item.danger) {
                            itemColor = 'danger';
                        }
                        return (
                            <TouchableRipple
                                key={item.action}
                                style={[styles.item, styles.padX]}
                                disabled={item.disabled}
                                accessibilityRole="button"
                                accessibilityLabel={item.label}
                                onPress={() => {
                                    onClose();
                                    onSelect(item.action);
                                }}
                            >
                                <Text variant="bodyLarge" style={styles.itemText(itemColor)} numberOfLines={1}>
                                    {item.label}
                                </Text>
                            </TouchableRipple>
                        );
                    })}
                    <TouchableRipple
                        style={[styles.item, styles.padX, styles.cancel]}
                        accessibilityRole="button"
                        onPress={onClose}
                    >
                        <Text variant="bodyLarge" style={styles.cancelText} numberOfLines={1}>
                            {coreT({key: 'ui.common.cancel'})}
                        </Text>
                    </TouchableRipple>
                </View>
            </Animated.View>
        </Modal>
    );
}
