/**
 * 图标选择底部面板：RN Modal + reanimated 从底部滑出，搜索框 + emoji 网格 +
 * 底部「自定义」入口。emoji 数据与选中态都走 props，本组件不认识业务。
 */
import React, {useEffect, useMemo, useState} from 'react';
import {FlatList, Keyboard, Modal, Platform, Pressable, StyleSheet, Text as RNText, useWindowDimensions, View, type DimensionValue, type EmitterSubscription} from 'react-native';
import Animated, {runOnJS, useAnimatedStyle, useSharedValue, withTiming} from 'react-native-reanimated';
import {Text, TextInput, TouchableRipple} from 'react-native-paper';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {CORE_LOCALE, coreT} from '@/i18n/core';
import {useTheme} from '@/ui/theme/ThemeContext';

const TIMING = {duration: 220};
/** 系统没给键盘动画时长时的兜底。 */
const KEYBOARD_TIMING = 250;
const SCRIM_OPACITY = 0.55;
const COLUMNS = 5;
const CELL_SIZE = 56;
const EMOJI_SIZE = 26;
/** 网格最大高度占屏比，超出滚动（FlatList 懒渲染）。 */
const GRID_MAX_HEIGHT_RATIO = 0.42;
const CELL_WIDTH: DimensionValue = `${100 / COLUMNS}%`;

// 朗读名跟界面语言走：中文界面读 zh 第一个词（主中文名），其它语言回退英文名；
// mobile 的 core 文案语言固定在 i18n/core（G6 切换时改那里）。
const ZH_READING = CORE_LOCALE.toLowerCase().startsWith('zh');

/** 网格数据源的一行：char 即存储值，name 与 zh 供搜索，zh 第一个词是中文界面下的朗读名，group 供将来的分组标题。 */
export type PickerEmoji = {readonly char: string; readonly name: string; readonly zh: readonly string[]; readonly group: string};

type Props = {
    visible: boolean;
    title?: string;
    /** 网格数据源：全部可选 emoji。 */
    items: readonly PickerEmoji[];
    /** 当前选中的 emoji 字符（高亮）；没有选中不传。 */
    selected?: string;
    searchPlaceholder?: string;
    /** 底部单独一行的入口文案（如「自定义图标…」）。 */
    customLabel: string;
    onSelectEmoji: (char: string) => void;
    onSelectCustom: () => void;
    /** 传了才显示「移除」入口：当前有自选图标时才有东西可移。 */
    removeLabel?: string;
    onRemove?: () => void;
    onClose: () => void;
    testID?: string;
};

// nm-style: keep-public — spec 的 ui 通用件（图标选择面板）：设置图标两级弹窗的第一级，
// 当前由 features/projects 消费；删除等于放弃该封装。
export function IconPickerSheet({visible, title, items, selected, searchPlaceholder, customLabel, onSelectEmoji, onSelectCustom, removeLabel, onRemove, onClose, testID}: Props) {
    const {tokens} = useTheme();
    const insets = useSafeAreaInsets();
    const window = useWindowDimensions();
    const [mounted, setMounted] = useState(visible);
    const [query, setQuery] = useState('');
    const progress = useSharedValue(0);
    const windowHeight = window.height;
    // 网格上限取整行：截在半行上，首屏最后一行图标会被拦腰切掉。
    const gridMaxHeight = Math.floor((windowHeight * GRID_MAX_HEIGHT_RATIO) / CELL_SIZE) * CELL_SIZE;
    // Modal 自己是一个窗口，系统不会为了键盘缩放它；面板贴底，只能自己按键盘高度让位。
    // 让位要跟着键盘的动画走：直接改 margin 会在键盘弹出的瞬间跳一下。
    const keyboardOffset = useSharedValue(0);
    useEffect(() => {
        // Android 只发 did 事件，iOS 只发 will 事件。
        const showEvent = Platform.OS === 'android' ? 'keyboardDidShow' : 'keyboardWillShow';
        const hideEvent = Platform.OS === 'android' ? 'keyboardDidHide' : 'keyboardWillHide';
        const show: EmitterSubscription = Keyboard.addListener(showEvent, e => {
            keyboardOffset.value = withTiming(e.endCoordinates.height, {duration: e.duration || KEYBOARD_TIMING});
        });
        const hide: EmitterSubscription = Keyboard.addListener(hideEvent, e => {
            keyboardOffset.value = withTiming(0, {duration: e.duration || KEYBOARD_TIMING});
        });
        return () => {
            show.remove();
            hide.remove();
        };
    }, [keyboardOffset]);
    // 键盘弹出后屏幕可用高度变小，面板的限高跟着让位量走，网格随之收缩。
    const keyboardMotion = useAnimatedStyle(() => ({marginBottom: keyboardOffset.value, maxHeight: windowHeight - keyboardOffset.value}));

    useEffect(() => {
        if (visible) {
            setMounted(true);
            setQuery('');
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

    // 搜索：输入按空白切成多个关键词，每个关键词在英文名、中文搜索词、emoji 字符上做
    // 不区分大小写的包含匹配，全部命中才保留（AND）；items 顺序稳定，结果保持稳定顺序。
    const filtered = useMemo(() => {
        const keys = query.trim().toLowerCase().split(/\s+/).filter(key => key !== '');
        if (keys.length === 0) {
            return items;
        }
        return items.filter(item => {
            const haystacks = [item.name, ...item.zh, item.char];
            return keys.every(key => haystacks.some(hay => hay.toLowerCase().includes(key)));
        });
    }, [items, query]);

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
                <Animated.View style={[styles.sheet, keyboardMotion, {backgroundColor: tokens.surfaceElevated, paddingBottom: Math.max(insets.bottom, 16)}]}>
                    {title ? (
                        <Text variant="titleMedium" style={[styles.title, {color: tokens.text}]}>
                            {title}
                        </Text>
                    ) : null}
                    <TextInput
                        value={query}
                        onChangeText={setQuery}
                        placeholder={searchPlaceholder}
                        placeholderTextColor={tokens.textTertiary}
                        textColor={tokens.text}
                        activeOutlineColor={tokens.primary}
                        outlineColor={tokens.outline}
                        style={styles.search}
                        testID={testID != null ? `${testID}-search` : undefined}
                    />
                    <FlatList
                        data={filtered}
                        numColumns={COLUMNS}
                        keyExtractor={item => item.char}
                        getItemLayout={(_data, index) => ({length: CELL_SIZE, offset: CELL_SIZE * Math.floor(index / COLUMNS), index})}
                        style={[styles.grid, {maxHeight: gridMaxHeight}]}
                        contentContainerStyle={styles.gridContent}
                        keyboardShouldPersistTaps="handled"
                        renderItem={({item}) => {
                            const active = item.char === selected;
                            return (
                                <Pressable
                                    style={[styles.cell, active && {backgroundColor: tokens.primaryContainer, borderRadius: tokens.menuCornerRadius}]}
                                    role="button"
                                    accessibilityLabel={ZH_READING ? (item.zh[0] ?? item.name) : item.name}
                                    accessibilityState={{selected: active}}
                                    onPress={() => onSelectEmoji(item.char)}
                                    testID={testID != null ? `${testID}-icon-${item.char}` : undefined}
                                >
                                    <RNText style={[styles.emoji, {color: active ? tokens.onPrimaryContainer : tokens.text}]}>
                                        {item.char}
                                    </RNText>
                                </Pressable>
                            );
                        }}
                    />
                    <View style={[styles.footer, {borderTopColor: tokens.borderLight}]}>
                        {removeLabel != null && onRemove != null ? (
                            <TouchableRipple
                                style={styles.footerItem}
                                accessibilityRole="button"
                                accessibilityLabel={removeLabel}
                                onPress={onRemove}
                                testID={testID != null ? `${testID}-remove` : undefined}
                            >
                                <Text variant="bodyLarge" style={{color: tokens.textSecondary}} numberOfLines={1}>
                                    {removeLabel}
                                </Text>
                            </TouchableRipple>
                        ) : null}
                        <TouchableRipple
                            style={[styles.footerItem, styles.footerEnd]}
                            accessibilityRole="button"
                            accessibilityLabel={customLabel}
                            onPress={onSelectCustom}
                            testID={testID != null ? `${testID}-custom` : undefined}
                        >
                            <Text variant="bodyLarge" style={{color: tokens.primary}} numberOfLines={1}>
                                {customLabel}
                            </Text>
                        </TouchableRipple>
                    </View>
                </Animated.View>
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
        maxHeight: '100%',
        borderTopLeftRadius: 28,
        borderTopRightRadius: 28,
        overflow: 'hidden',
    },
    title: {
        marginTop: 20,
        marginHorizontal: 24,
    },
    search: {
        marginTop: 12,
        marginHorizontal: 24,
    },
    grid: {
        // 面板比屏幕高时只有网格让位，否则被挤出屏幕的是底部的「自定义」入口。
        flexShrink: 1,
        marginTop: 4,
    },
    gridContent: {
        paddingHorizontal: 16,
        paddingBottom: 8,
    },
    cell: {
        width: CELL_WIDTH,
        height: CELL_SIZE,
        alignItems: 'center',
        justifyContent: 'center',
    },
    emoji: {
        fontSize: EMOJI_SIZE,
    },
    footer: {
        flexDirection: 'row',
        alignItems: 'center',
        borderTopWidth: StyleSheet.hairlineWidth,
    },
    footerItem: {
        paddingVertical: 16,
        paddingHorizontal: 24,
    },
    footerEnd: {
        marginLeft: 'auto',
    },
});
