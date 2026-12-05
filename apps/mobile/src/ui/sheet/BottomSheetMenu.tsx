/**
 * Simple action sheet (Modal) aligned with prototype bottom sheet menus.
 * 吸收了原 SessionActionsDrawer（cr-fix-spec comp-rest/C-6）：未提供回调的项
 * 传 disabled 置灰不可点，不再需要平行的 drawer 实现。
 * 项可带一层 subMenu：显隐由外部持有（visible），点父项调 open 进子列表，
 * 子列表的取消 / 选择走子级 onClose / onSelect；本组件不持有任何开关状态。
 */
import React from 'react';
import {coreT} from '@/i18n/core';
import {Pressable, StyleSheet, Text} from 'react-native';
import {ModalShell} from '@/ui/dialog/ModalShell';
import {IconTile} from '@/ui/icon-tile/IconTile';
import type {LineIconName} from '@/ui/icons/line-icons';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useTheme} from '@/ui/theme/ThemeContext';

/** 子菜单的形状：与 MenuModel 的 subMenu 结构兼容（结构类型对接，不反向依赖 lib）。 */
export interface SheetSubMenu {
    readonly title?: string;
    readonly visible: boolean;
    readonly items: SheetMenuItem[];
    readonly open: () => void;
    readonly onSelect: (action: string) => void;
    readonly onClose: () => void;
}

export interface SheetMenuItem {
    readonly label: string;
    readonly action: string;
    readonly danger?: boolean;
    /** 置灰不可点（对应原 SessionActionsDrawer 的「未传 action 回调」项）。 */
    readonly disabled?: boolean;
    /** 一层子菜单（不再嵌套）。 */
    readonly subMenu?: SheetSubMenu;
    /** 标签前的单线图标，不传不渲染。 */
    readonly line?: LineIconName;
}

type Props = {
    visible: boolean;
    title?: string;
    items: SheetMenuItem[];
    onSelect: (action: string) => void;
    onClose: () => void;
};

export function BottomSheetMenu({
    visible,
    title,
    items,
    onSelect,
    onClose,
}: Props) {
    const {tokens} = useTheme();
    const insets = useSafeAreaInsets();
    // 某项的子菜单开着就整张切到子列表（父项隐藏）；子菜单收起即回到父列表。
    const opened = items.find(item => item.subMenu?.visible)?.subMenu;
    const activeTitle = opened?.title ?? title;
    const activeItems = opened != null ? opened.items : items;
    const activeOnSelect = opened != null ? opened.onSelect : onSelect;
    const activeOnClose = opened != null ? opened.onClose : onClose;

    return (
        <ModalShell
            visible={visible}
            onClose={activeOnClose}
            variant="bottom"
            animationType="slide"
            statusBarTranslucent
            backdropColor={tokens.scrimMenu}
            panelStyle={[styles.sheet, {paddingBottom: Math.max(insets.bottom, 16)}]}
        >
            {activeTitle ? (
                <Text style={[styles.title, {color: tokens.textSecondary}]}>
                    {activeTitle}
                </Text>
            ) : null}
            {activeItems.map(item => {
                let labelColor: string;
                if (item.disabled) {
                    labelColor = tokens.textTertiary;
                } else if (item.danger) {
                    labelColor = tokens.danger;
                } else {
                    labelColor = tokens.text;
                }
                return (
                    <Pressable
                        key={item.action}
                        style={[styles.item, {borderTopColor: tokens.border}]}
                        disabled={item.disabled}
                        onPress={() => {
                            if (item.subMenu != null) {
                                item.subMenu.open();
                                return;
                            }
                            // 子列表里选项：子菜单与父菜单一起收起，父层不留在确认框 / toast 底下。
                            if (opened != null) {
                                opened.onClose();
                            }
                            onClose();
                            activeOnSelect(item.action);
                        }}
                    >
                        {item.line != null ? <IconTile bare line={item.line} danger={item.danger} /> : null}
                        <Text style={[styles.itemText, {color: labelColor}]}>{item.label}</Text>
                    </Pressable>
                );
            })}
            <Pressable
                style={[styles.item, {borderTopColor: tokens.border}]}
                onPress={activeOnClose}
            >
                <Text style={[styles.itemText, {color: tokens.textSecondary}]}>{coreT({key: "ui.common.cancel"})}</Text>
            </Pressable>
        </ModalShell>
    );
}

const styles = StyleSheet.create({
    sheet: {
        borderTopLeftRadius: 12,
        borderTopRightRadius: 12,
        overflow: 'hidden',
    },
    title: {
        textAlign: 'center',
        paddingVertical: 12,
        fontSize: 13,
    },
    item: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 16,
        paddingHorizontal: 20,
        borderTopWidth: StyleSheet.hairlineWidth,
    },
    itemText: {
        fontSize: 16,
    },
});
