/**
 * 图标选择底部面板：RN Modal + reanimated 从底部滑出，搜索框 + Material 图标网格 +
 * 底部「自定义」入口。图标名与选中态都走 props，本组件不认识业务。
 */
import React, {useEffect, useMemo, useState} from 'react';
import {FlatList, Modal, Pressable, StyleSheet, useWindowDimensions, View, type DimensionValue} from 'react-native';
import Animated, {runOnJS, useAnimatedStyle, useSharedValue, withTiming} from 'react-native-reanimated';
import {Text, TextInput, TouchableRipple} from 'react-native-paper';
import MaterialDesignIcons from '@react-native-vector-icons/material-design-icons';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {coreT} from '@/i18n/core';
import {MaterialIcons} from '@/lib/icons/material-icons';
import {useTheme} from '@/ui/theme/ThemeContext';

const TIMING = {duration: 220};
const SCRIM_OPACITY = 0.55;
const COLUMNS = 5;
const CELL_SIZE = 56;
/** 网格最大高度占屏比，超出滚动（FlatList 懒渲染）。 */
const GRID_MAX_HEIGHT_RATIO = 0.42;
const CELL_WIDTH: DimensionValue = `${100 / COLUMNS}%`;

type Props = {
    visible: boolean;
    title?: string;
    /** 网格数据源：全部可用图标名（已排序）。 */
    names: readonly string[];
    /** 当前选中的图标名（高亮）；没有选中不传。 */
    selected?: string;
    searchPlaceholder?: string;
    /** 网格小节标题（如「Material 图标」）。 */
    sectionLabel?: string;
    /** 底部单独一行的入口文案（如「自定义图标…」）。 */
    customLabel: string;
    onSelectIcon: (name: string) => void;
    onSelectCustom: () => void;
    onClose: () => void;
    testID?: string;
};

// nm-style: keep-public — spec 的 ui 通用件（图标选择面板）：设置图标两级弹窗的第一级，
// 当前由 features/projects 消费；删除等于放弃该封装。
export function IconPickerSheet({visible, title, names, selected, searchPlaceholder, sectionLabel, customLabel, onSelectIcon, onSelectCustom, onClose, testID}: Props) {
    const {tokens} = useTheme();
    const insets = useSafeAreaInsets();
    const window = useWindowDimensions();
    const [mounted, setMounted] = useState(visible);
    const [query, setQuery] = useState('');
    const progress = useSharedValue(0);
    const windowHeight = window.height;
    // 网格上限取整行：截在半行上，首屏最后一行图标会被拦腰切掉。
    const gridMaxHeight = Math.floor((windowHeight * GRID_MAX_HEIGHT_RATIO) / CELL_SIZE) * CELL_SIZE;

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

    // 搜索按名字包含过滤；names 已排序，结果保持稳定顺序。
    const filtered = useMemo(() => {
        const key = query.trim().toLowerCase();
        if (key === '') {
            return names;
        }
        return names.filter(name => name.includes(key));
    }, [names, query]);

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
                <View style={[styles.sheet, {backgroundColor: tokens.surfaceElevated, paddingBottom: Math.max(insets.bottom, 16)}]}>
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
                    {sectionLabel ? (
                        <Text variant="labelMedium" style={[styles.section, {color: tokens.textSecondary}]}>
                            {sectionLabel}
                        </Text>
                    ) : null}
                    <FlatList
                        data={filtered}
                        numColumns={COLUMNS}
                        keyExtractor={name => name}
                        getItemLayout={(_data, index) => ({length: CELL_SIZE, offset: CELL_SIZE * Math.floor(index / COLUMNS), index})}
                        style={[styles.grid, {maxHeight: gridMaxHeight}]}
                        contentContainerStyle={styles.gridContent}
                        keyboardShouldPersistTaps="handled"
                        renderItem={({item}) => {
                            const active = item === selected;
                            return (
                                <Pressable
                                    style={[styles.cell, active && {backgroundColor: tokens.primaryContainer, borderRadius: tokens.menuCornerRadius}]}
                                    role="button"
                                    accessibilityLabel={item}
                                    accessibilityState={{selected: active}}
                                    onPress={() => onSelectIcon(item)}
                                    testID={testID != null ? `${testID}-icon-${item}` : undefined}
                                >
                                    <MaterialDesignIcons name={MaterialIcons.asIconName(item)} size={24} color={active ? tokens.onPrimaryContainer : tokens.text} />
                                </Pressable>
                            );
                        }}
                    />
                    <TouchableRipple
                        style={[styles.custom, {borderTopColor: tokens.borderLight}]}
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
    section: {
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
    custom: {
        paddingVertical: 16,
        paddingHorizontal: 24,
        borderTopWidth: StyleSheet.hairlineWidth,
    },
});
