/**
 * VFS 文件/目录卡片行：ListCard 基座 + 图标块（目录 folder / 文件
 * file-document-outline）+ 徽标与副标题（文案由 VfsRowMapper 映射好随行带来）。
 * 行尾槽批量态放勾选框，常态放 ⋯ 行菜单——锚定在按钮上的浮层菜单（与会话行同款），
 * 开关状态由 hook 持有（menuOpen / menuItems 由宿主按 menuPath 给当前行）。
 */
import React from 'react';
import {StyleSheet, View} from 'react-native';
import {IconButton as PaperIconButton, Menu} from 'react-native-paper';
import {IconButton} from '@/ui/button/IconButton';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {Badge, type BadgeTone} from '@/ui/badge/Badge';
import {ListCard} from '@/ui/list-card/ListCard';
import {coreT} from '@/i18n/core';
import {useTheme} from '@/ui/theme/ThemeContext';
import {type SheetMenuItem} from '@/ui/sheet/BottomSheetMenu';
import {type MappedVfsRow} from '@/lib/vfs/vfs-row-mapper';

/** 行徽标 tone → Badge tone（纳入/跟随/中性三态，soft 容器色对）。 */
const BADGE_TONES: Record<'in' | 'follow' | 'muted', BadgeTone> = {in: 'primary', follow: 'warning', muted: 'neutral'};

/** 行菜单各项的图标（按动作键）。 */
const ROW_MENU_ICONS: Record<string, string> = {export: 'upload-outline', import: 'download-outline', 'toggle-include': 'toggle-switch-outline', rename: 'pencil-outline', delete: 'delete-outline'};

type Props = {
    row: MappedVfsRow;
    batchActive: boolean;
    selected: boolean;
    /** 语义由调用方分派：批量态勾选，常态打开目录 / 文件。 */
    onPress: () => void;
    /** 长按进批量；readOnly 不传。 */
    onLongPress?: () => void;
    /** 点行尾 ⋯ 开菜单；readOnly 不传（整行无菜单）。 */
    onMenu?: () => void;
    /** 本行的菜单是否开着（hook 的 menuPath 等于本行路径）。 */
    menuOpen?: boolean;
    /** 本行的菜单项（只在本行菜单开着时有内容）。 */
    menuItems?: readonly SheetMenuItem[];
    onMenuSelect?: (action: string) => void;
    onMenuClose?: () => void;
};

export function VfsRow({row, batchActive, selected, onPress, onLongPress, onMenu, menuOpen = false, menuItems = [], onMenuSelect, onMenuClose}: Props) {
    const {tokens} = useTheme();
    let trailing: React.ReactNode = null;
    if (batchActive) {
        trailing = <BatchCheckbox checked={selected} onToggle={onPress} accessibilityLabel={row.name} />;
    } else if (onMenu) {
        trailing = (
            <Menu
                visible={menuOpen}
                onDismiss={onMenuClose}
                contentStyle={{backgroundColor: tokens.surfaceElevated, borderRadius: tokens.menuCornerRadius}}
                anchor={<IconButton icon="dots-vertical" tone="primary" onPress={onMenu} accessibilityLabel={coreT({key: "ui.vfs.more_actions_aria"})} testID={`vfs-row-menu-${row.name}`} />}
            >
                {menuItems.map(item => (
                    <Menu.Item
                        key={item.action}
                        dense
                        // MD2 主题下 Menu.Item 的图标色写死为文字色的淡化，传节点才能取主题色。
                        leadingIcon={() => <PaperIconButton icon={ROW_MENU_ICONS[item.action] ?? 'help-circle-outline'} iconColor={tokens.primary} size={20} style={styles.menuIcon} />}
                        disabled={item.disabled}
                        // 带 subMenu 的项（导入形式）不关父菜单：子列表的 sheet 盖在上面，收起时连父菜单一起关（宿主的 onImportSheetClose）。
                        onPress={() => {
                            if (item.subMenu) {
                                item.subMenu.open();
                                return;
                            }
                            // 普通项：先收菜单再派发动作（受控的 Menu 不会自己收，动作弹出的对话框关掉后菜单会露出来）。
                            onMenuClose?.();
                            onMenuSelect?.(item.action);
                        }}
                        title={item.label}
                        titleStyle={{color: item.danger ? tokens.danger : tokens.text}}
                    />
                ))}
            </Menu>
        );
    }

    return (
        // 外层 testID 是 e2e 的行存在性定位锚（vfs.page expectRowVisible/expectRowMissing）。
        <View testID={`vfs-row-${row.name}`}>
            <ListCard
                testID={`vfs-row-item-${row.name}`}
                accessibilityLabel={row.name}
                onPress={onPress}
                onLongPress={onLongPress}
                selected={selected}
                icon={row.kind === 'dir' ? 'folder' : 'file-document-outline'}
                title={row.name}
                subtitle={row.subtitle}
                badges={row.badge ? <Badge tone={BADGE_TONES[row.badge.tone]} variant="soft">{row.badge.label}</Badge> : null}
                trailing={trailing}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    menuIcon: {margin: 0, width: 28},
});
