/**
 * 锚定浮窗菜单：点某个按钮后，在按钮正下方升起一张小卡片（右缘与按钮对齐），点遮罩或按返回键收起。
 * 与 BottomSheetMenu（整张底部菜单）的区别：贴着触发它的按钮、只有几项、不挡下半屏。
 * 锚点由调用方传入（children），显隐由调用方持有（visible）；本组件不持有开关状态。
 */
import React, {useEffect, useRef, useState} from 'react';
import {Modal, Platform, Pressable, StyleSheet, Text, View} from 'react-native';
import {LineIcon, type LineIconName} from '@/ui/icons/line-icons';
import {useTheme} from '@/ui/theme/ThemeContext';

export type PopoverMenuItem = {
    label: string;
    line: LineIconName;
    onPress: () => void;
    testID?: string;
};

type AnchorRect = {x: number; y: number; width: number; height: number};

type Props = {
    visible: boolean;
    onClose: () => void;
    items: ReadonlyArray<PopoverMenuItem>;
    testID?: string;
    children: React.ReactElement;
};

const CARD_WIDTH = 180;
const EDGE_GAP = 8;
/** 卡片与按钮下沿的间距。 */
const ANCHOR_GAP = 6;

export function PopoverMenu({visible, onClose, items, testID, children}: Props) {
    const {tokens} = useTheme();
    const anchorRef = useRef<View>(null);
    const [rect, setRect] = useState<AnchorRect | null>(null);

    // 打开时现量按钮在窗口里的位置：列表滚动、横竖屏、字体缩放都会让位置变，不能缓存。
    useEffect(() => {
        if (!visible) {
            setRect(null);
            return;
        }
        const view = anchorRef.current;
        if (view == null) {
            return;
        }
        view.measureInWindow((x, y, width, height) => setRect({x, y, width, height}));
    }, [visible]);

    return (
        <View ref={anchorRef} collapsable={false}>
            {children}
            <Modal transparent visible={visible && rect != null} animationType="fade" statusBarTranslucent onRequestClose={onClose}>
                <Pressable style={styles.scrim} onPress={onClose} accessibilityRole="button">
                    {rect == null ? null : (
                        <View
                            testID={testID}
                            style={[styles.card, {backgroundColor: tokens.surfaceElevated, top: rect.y + rect.height + ANCHOR_GAP, left: Math.max(EDGE_GAP, rect.x + rect.width - CARD_WIDTH)}]}
                        >
                            {items.map(item => (
                                <Pressable
                                    key={item.label}
                                    testID={item.testID}
                                    role="button"
                                    accessibilityLabel={item.label}
                                    onPress={() => {
                                        onClose();
                                        item.onPress();
                                    }}
                                    style={styles.item}
                                >
                                    <LineIcon name={item.line} color={tokens.primary} size={20} />
                                    <Text style={[styles.label, {color: tokens.text}]}>{item.label}</Text>
                                </Pressable>
                            ))}
                        </View>
                    )}
                </Pressable>
            </Modal>
        </View>
    );
}

const styles = StyleSheet.create({
    scrim: {flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.12)'},
    card: {
        position: 'absolute',
        width: CARD_WIDTH,
        borderRadius: 16,
        paddingVertical: 6,
        ...Platform.select({
            android: {elevation: 8},
            ios: {shadowColor: 'black', shadowOffset: {width: 0, height: 10}, shadowOpacity: 0.16, shadowRadius: 30},
        }),
    },
    item: {height: 44, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14},
    label: {fontSize: 15},
});
