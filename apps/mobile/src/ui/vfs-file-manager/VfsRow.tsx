/**
 * VFS 文件/目录卡片行：ListCard 基座 + 图标块（目录 folder / 文件
 * file-document-outline）+ 徽标与副标题（文案由 VfsRowMapper 映射好随行带来）。
 * 行尾槽批量态放勾选框，常态放 ⋯ 行菜单（readOnly 不传 onMenu 即无菜单）。
 */
import React from 'react';
import {View} from 'react-native';
import {IconButton} from '@/ui/button/IconButton';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {Badge, type BadgeTone} from '@/ui/badge/Badge';
import {ListCard} from '@/ui/list-card/ListCard';
import {coreT} from '@/i18n/core';
import {type MappedVfsRow} from '@/lib/vfs/vfs-row-mapper';

/** 行徽标 tone → Badge tone（纳入/跟随/中性三态，soft 容器色对）。 */
const BADGE_TONES: Record<'in' | 'follow' | 'muted', BadgeTone> = {in: 'primary', follow: 'warning', muted: 'neutral'};

type Props = {
    row: MappedVfsRow;
    batchActive: boolean;
    selected: boolean;
    /** 语义由调用方分派：批量态勾选，常态打开目录 / 文件。 */
    onPress: () => void;
    /** 长按进批量；readOnly 不传。 */
    onLongPress?: () => void;
    /** 行尾 ⋯ 菜单；批量态不渲染。 */
    onMenu?: () => void;
};

export function VfsRow({row, batchActive, selected, onPress, onLongPress, onMenu}: Props) {
    let trailing: React.ReactNode = null;
    if (batchActive) {
        trailing = <BatchCheckbox checked={selected} onToggle={onPress} accessibilityLabel={row.name} />;
    } else if (onMenu) {
        trailing = <IconButton icon="dots-vertical" tone="primary" onPress={onMenu} accessibilityLabel={coreT({key: "ui.vfs.more_actions_aria"})} testID={`vfs-row-menu-${row.name}`} />;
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
