/**
 * VFS 文件/目录卡片行：ListCard 基座 + 图标块（目录 folder / 文件
 * file-document-outline）+ 徽标与副标题（文案由 VfsRowMapper 映射好随行带来）。
 * 行尾槽批量态放勾选框，常态放 ⋯ 行菜单——锚定在按钮上的浮层菜单（与会话行同款），
 * 开关状态由 hook 持有（menuOpen / menuItems 由宿主按 menuPath 给当前行）。
 */
import React from 'react';
import {View} from 'react-native';
import {IconButton} from '@/ui/button/IconButton';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {Badge, type BadgeTone} from '@/ui/badge/Badge';
import {ListCard} from '@/ui/list-card/ListCard';
import {coreT} from '@/lib/infra/i18n/core';
import {PopoverMenu} from '@/ui/popover-menu/PopoverMenu';
import {type SheetMenuItem} from '@/ui/sheet/BottomSheetMenu';
import {type MappedVfsRow} from '@/lib/logic/vfs/vfs-row-mapper';

/** 行徽标 tone → Badge tone（纳入/跟随/中性三态，soft 容器色对）。 */
const BADGE_TONES: Record<'in' | 'follow' | 'muted', BadgeTone> = {in: 'primary', follow: 'warning', muted: 'neutral'};

type Props = {
    row: MappedVfsRow;
    batchActive: boolean;
    selected: boolean;
    /** 置灰（选择模式下被移动项自身子树）：整行降透明度、不可点。 */
    disabled?: boolean;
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

export function VfsRow({row, batchActive, selected, disabled = false, onPress, onLongPress, onMenu, menuOpen = false, menuItems = [], onMenuSelect, onMenuClose}: Props) {
    let trailing: React.ReactNode = null;
    if (batchActive) {
        trailing = <BatchCheckbox checked={selected} onToggle={onPress} accessibilityLabel={row.name} />;
    } else if (onMenu) {
        trailing = (
            <PopoverMenu
                visible={menuOpen}
                onClose={() => onMenuClose?.()}
                items={menuItems.map(item => ({
                    label: item.label,
                    line: item.line ?? 'dots',
                    danger: item.danger,
                    disabled: item.disabled,
                    testID: `vfs-row-menu-item-${item.action}`,
                    // 普通项选中即收起菜单；带 subMenu 的项（导入形式）不收：子列表盖在上面，可见性按「本行菜单还开着」判定，收起时连本菜单一起关。
                    keepOpen: item.subMenu != null,
                    onPress: () => {
                        if (item.subMenu) {
                            item.subMenu.open();
                            return;
                        }
                        onMenuSelect?.(item.action);
                    },
                }))}
                testID={`vfs-row-menu-content-${row.name}`}
            >
                <IconButton line="dots" tone="primary" onPress={onMenu} accessibilityLabel={coreT({key: "ui.vfs.more_actions_aria"})} testID={`vfs-row-menu-${row.name}`} />
            </PopoverMenu>
        );
    }

    return (
        // 外层 testID 是 e2e 的行存在性定位锚（vfs.page expectRowVisible/expectRowMissing）。
        <View testID={`vfs-row-${row.name}`}>
            <ListCard
                testID={`vfs-row-item-${row.name}`}
                accessibilityLabel={row.name}
                disabled={disabled}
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
