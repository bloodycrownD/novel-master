/**
 * 选项弹窗（AppDialog）：「从几项里选一个」的居中小卡片，每项一行（左侧单线图标 + 文字），没有按钮行。
 * 当选择器用时给当前项标 `selected`：文字主题色、行尾对号。点某项先关闭（onDismiss，让调用方先收起
 * 行菜单等状态）再执行该项的回调；点遮罩 / 按返回键就是整体取消，没有「返回上一级」。visible 为 false 时整个卸载。
 */
import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {LineIcon, type LineIconName} from '@/ui/icons/line-icons';
import {useTheme} from '@/ui/theme/ThemeContext';
import {AppDialog} from './AppDialog';

export type ChoiceDialogItem = {
    label: string;
    /** 左侧单线图标；整组选项都没有图标时不传，图标位留空让各行文字对齐。 */
    line?: LineIconName;
    onPress: () => void;
    testID?: string;
    /** 当前选中项（选择器用）：文字主题色、行尾对号。 */
    selected?: boolean;
};

type Props = {
    visible: boolean;
    title: string;
    items: ReadonlyArray<ChoiceDialogItem>;
    onDismiss: () => void;
    testID?: string;
};

export function ChoiceDialog({visible, title, items, onDismiss, testID}: Props) {
    const {tokens} = useTheme();

    // 关闭时整棵不挂（AppDialog 的 safe-area / 键盘监听只该在窗口打开时跑）。
    if (!visible) {
        return null;
    }

    return (
        <AppDialog visible title={title} onDismiss={onDismiss} testID={testID}>
            {items.map(item => {
                const selected = item.selected ?? false;
                return (
                    <Pressable
                        key={item.label}
                        testID={item.testID}
                        role="button"
                        accessibilityLabel={item.label}
                        accessibilityState={{selected}}
                        onPress={() => {
                            onDismiss();
                            item.onPress();
                        }}
                        style={styles.item}
                    >
                        <View style={styles.iconSlot}>{item.line == null ? null : <LineIcon name={item.line} color={tokens.primary} size={20} />}</View>
                        <Text style={[styles.label, {color: selected ? tokens.primary : tokens.text}]}>{item.label}</Text>
                        {selected ? <LineIcon name="check" color={tokens.primary} size={18} /> : null}
                    </Pressable>
                );
            })}
        </AppDialog>
    );
}

const styles = StyleSheet.create({
    item: {height: 50, flexDirection: 'row', alignItems: 'center', gap: 12},
    iconSlot: {width: 20, alignItems: 'center'},
    label: {flex: 1, fontSize: 15},
});
