/**
 * 选项弹窗（AppDialog）：「从几项里选一个」的居中小卡片，每项一行（左侧单线图标 + 文字），没有按钮行。
 * 点某项先关闭（onDismiss，让调用方先收起行菜单等状态）再执行该项的回调；
 * 点遮罩 / 按返回键就是整体取消，没有「返回上一级」。visible 为 false 时整个卸载。
 */
import React from 'react';
import {Pressable, StyleSheet, Text} from 'react-native';
import {LineIcon, type LineIconName} from '@/ui/icons/line-icons';
import {useTheme} from '@/ui/theme/ThemeContext';
import {AppDialog} from './AppDialog';

export type ChoiceDialogItem = {
    label: string;
    line: LineIconName;
    onPress: () => void;
    testID?: string;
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
            {items.map(item => (
                <Pressable
                    key={item.label}
                    testID={item.testID}
                    role="button"
                    accessibilityLabel={item.label}
                    onPress={() => {
                        onDismiss();
                        item.onPress();
                    }}
                    style={styles.item}
                >
                    <LineIcon name={item.line} color={tokens.primary} size={20} />
                    <Text style={[styles.label, {color: tokens.text}]}>{item.label}</Text>
                </Pressable>
            ))}
        </AppDialog>
    );
}

const styles = StyleSheet.create({
    item: {height: 50, flexDirection: 'row', alignItems: 'center', gap: 12},
    label: {fontSize: 15},
});
