/**
 * 锚定浮窗菜单（全应用唯一的「贴着触发按钮弹出的小卡片」）：点某个按钮后，在按钮下方升起一张小卡片
 * （右缘与按钮对齐；下方放不下或指定 placement='top' 时弹在按钮上方），点遮罩或按返回键收起。
 * 背后有浅色遮罩（主题 scrimMenu，可按调用方覆盖）。与 BottomSheetMenu（整张底部菜单）、
 * ChoiceDialog（居中的「从中选一个」）的区别：贴着触发它的按钮、只有几项、不挡下半屏。
 * 锚点由调用方传入（children），显隐由调用方持有（visible）；本组件不持有开关状态。
 * LineIcon 的 color 是 props（非样式），经 useUnistyles 取主题值。
 */
import React, {useEffect, useRef, useState} from 'react';
import {Modal, Pressable, Text, View, useWindowDimensions, type StyleProp, type ViewStyle} from 'react-native';
import {useUnistyles} from 'react-native-unistyles';
import {LineIcon, type LineIconName} from '@/ui/icons/line-icons';
import {popoverMenuStyles as styles} from '@/styles/ui/popover-menu/PopoverMenu.styles';

export type PopoverMenuItem = {
    label: string;
    /** 标签前的单线图标，不传不渲染（原 BottomSheetMenu 的无图标项直通过来保持无图标）。 */
    line?: LineIconName;
    onPress: () => void;
    testID?: string;
    /** 危险项（删除等）：文字与图标用 danger 色。 */
    danger?: boolean;
    /** 置灰且点了没反应。 */
    disabled?: boolean;
    /** 按下后不收起菜单（带子弹层的项：子弹层盖在菜单上，由子弹层收起时一并关菜单）。 */
    keepOpen?: boolean;
};

type AnchorRect = {x: number; y: number; width: number; height: number};

type Props = {
    visible: boolean;
    onClose: () => void;
    items: ReadonlyArray<PopoverMenuItem>;
    testID?: string;
    /** 卡片相对按钮的位置；默认在按钮下方，下方放不下时自动翻到上方。 */
    placement?: 'bottom' | 'top';
    /** 遮罩色；默认主题的菜单档遮罩。 */
    scrim?: string;
    /** 锚点包壳 View 的样式（宿主要它参与布局时用，如批量胶囊里让壳撑满一格）。 */
    anchorStyle?: StyleProp<ViewStyle>;
    children: React.ReactElement;
};

/** 卡片与屏幕左右、上下边缘的最小间距。 */
const EDGE_GAP = 8;
/** 卡片与按钮的间距。 */
const ANCHOR_GAP = 6;

export function PopoverMenu({visible, onClose, items, testID, placement = 'bottom', scrim, anchorStyle, children}: Props) {
    const {theme} = useUnistyles();
    const {width: windowWidth, height: windowHeight} = useWindowDimensions();
    const anchorRef = useRef<View>(null);
    const [rect, setRect] = useState<AnchorRect | null>(null);
    const [cardHeight, setCardHeight] = useState(0);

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

    let position = null;
    // 卡片高度要等它自己排版后才知道（onLayout 回填）：首次先按高度 0 摆在按钮下方，量到后再定最终位置。
    if (rect != null) {
        const below = rect.y + rect.height + ANCHOR_GAP;
        const above = rect.y - ANCHOR_GAP - cardHeight;
        // 指定的一侧放不下就翻到另一侧；两侧都放不下时取空隙大的一侧并贴边。
        const fitsBelow = below + cardHeight <= windowHeight - EDGE_GAP;
        const fitsAbove = above >= EDGE_GAP;
        const openUp = placement === 'top' ? (fitsAbove || !fitsBelow) : (!fitsBelow && fitsAbove);
        position = {
            top: openUp ? Math.max(EDGE_GAP, above) : Math.min(below, windowHeight - EDGE_GAP - cardHeight),
            left: Math.min(Math.max(EDGE_GAP, rect.x + rect.width - 180), windowWidth - 180 - EDGE_GAP),
        };
    }

    return (
        <View ref={anchorRef} collapsable={false} style={anchorStyle}>
            {children}
            <Modal transparent visible={visible && rect != null} animationType="fade" statusBarTranslucent onRequestClose={onClose}>
                <Pressable style={scrim != null ? [styles.scrim, {backgroundColor: scrim}] : styles.scrim} onPress={onClose} accessibilityRole="button">
                    {position == null ? null : (
                        <View
                            testID={testID}
                            onLayout={event => setCardHeight(event.nativeEvent.layout.height)}
                            style={[styles.card, {top: position.top, left: position.left}]}
                        >
                            {items.map(item => {
                                const disabled = item.disabled ?? false;
                                let color = theme.text;
                                if (disabled) {
                                    color = theme.textTertiary;
                                } else if (item.danger) {
                                    color = theme.danger;
                                }
                                return (
                                    <Pressable
                                        key={item.label}
                                        testID={item.testID}
                                        role="button"
                                        accessibilityLabel={item.label}
                                        accessibilityState={{disabled}}
                                        disabled={disabled}
                                        onPress={() => {
                                            // 选中即收起（受控的显隐由宿主持有）；带子弹层的项留着，由子弹层收起时一并关。
                                            if (!item.keepOpen) {
                                                onClose();
                                            }
                                            item.onPress();
                                        }}
                                        style={styles.item}
                                    >
                                        {item.line == null ? null : <LineIcon name={item.line} color={disabled ? theme.textTertiary : theme.primary} size={20} />}
                                        <Text style={styles.label(color)}>{item.label}</Text>
                                    </Pressable>
                                );
                            })}
                        </View>
                    )}
                </Pressable>
            </Modal>
        </View>
    );
}
