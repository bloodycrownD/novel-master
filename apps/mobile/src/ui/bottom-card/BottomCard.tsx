/**
 * 底部升起的选项卡片（风格稿 batch-more 方案 1）：半透明遮罩盖住整屏，一张与屏幕左右各留 16 的圆角卡片
 * 浮在调用方给定的位置（通常是底部胶囊的正上方），每项一行「图标 + 文字」。点某项回调并关闭；点遮罩关闭。
 * 传了 onBack 时顶部多一行「‹ 标题」，点它或按返回键退回上一级，而不是关闭。
 * 显隐由调用方持有（visible）；本组件不持有开关状态。
 */
import React from 'react';
import {Modal, Platform, Pressable, StyleSheet, Text, View} from 'react-native';
import {Icon} from 'react-native-paper';
import {useTheme} from '@/ui/theme/ThemeContext';

export type BottomCardItem = {
    label: string;
    /** Material 字体图标名。 */
    icon: string;
    onPress: () => void;
    disabled?: boolean;
    testID?: string;
    /** 点了不关闭（父项：由调用方把卡片内容换成它的子项）。 */
    keepOpen?: boolean;
};

type Props = {
    visible: boolean;
    /** 点遮罩：整张关闭。 */
    onClose: () => void;
    /** 系统返回键（没传 onBack 时与 onClose 相同）。 */
    onRequestClose: () => void;
    /** 二级列表的父项名称；传了才渲染「返回上一级」行。 */
    title?: string;
    /** 二级列表返回上一级；传了 title 才有意义。 */
    onBack?: () => void;
    items: ReadonlyArray<BottomCardItem>;
    /** 卡片下沿距屏幕底部的距离。 */
    bottom: number;
    testID?: string;
};

export function BottomCard({visible, onClose, onRequestClose, title, onBack, items, bottom, testID}: Props) {
    const {tokens} = useTheme();
    if (!visible) {
        return null;
    }
    return (
        <Modal transparent visible animationType="fade" statusBarTranslucent onRequestClose={onRequestClose}>
            <Pressable style={styles.scrim} onPress={onClose} accessibilityRole="button" accessibilityLabel={title}>
                <View testID={testID} style={[styles.card, {backgroundColor: tokens.surfaceElevated, bottom}]}>
                    {title != null ? (
                        <Pressable testID={testID == null ? undefined : `${testID}-back`} role="button" accessibilityLabel={title} onPress={onBack} style={styles.item}>
                            <Icon source="chevron-left" size={22} color={tokens.text} />
                            <Text style={[styles.label, {color: tokens.text}]}>{title}</Text>
                        </Pressable>
                    ) : null}
                    {items.map(item => {
                        const color = item.disabled ? tokens.textTertiary : tokens.text;
                        return (
                            <Pressable
                                key={item.label}
                                testID={item.testID}
                                role="button"
                                accessibilityLabel={item.label}
                                accessibilityState={{disabled: item.disabled ?? false}}
                                disabled={item.disabled}
                                onPress={() => {
                                    if (!item.keepOpen) {
                                        onClose();
                                    }
                                    item.onPress();
                                }}
                                style={styles.item}
                            >
                                <Icon source={item.icon} size={22} color={color} />
                                <Text style={[styles.label, {color}]}>{item.label}</Text>
                            </Pressable>
                        );
                    })}
                </View>
            </Pressable>
        </Modal>
    );
}

const styles = StyleSheet.create({
    scrim: {flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.18)'},
    card: {
        position: 'absolute',
        left: 16,
        right: 16,
        borderRadius: 20,
        paddingVertical: 6,
        ...Platform.select({
            android: {elevation: 8},
            ios: {shadowColor: 'black', shadowOffset: {width: 0, height: 10}, shadowOpacity: 0.16, shadowRadius: 30},
        }),
    },
    item: {height: 50, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 14},
    label: {fontSize: 15},
});
