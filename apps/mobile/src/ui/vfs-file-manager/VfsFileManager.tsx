/**
 * VFS 文件浏览器纯组件：顶栏 + 列表 + 菜单装配 + 徽标。只收控制器 hook
 * （lib/hooks/useVfsFileManager）给出的状态与动作，不持有业务状态、不碰
 * service / runtime。
 */
import React from 'react';
import {FlatList, Pressable, Text, View} from 'react-native';
import {ParentDirIcon} from '@/components/icons/TabIcons';
import {BottomSheetMenu, type SheetMenuItem} from '@/components/sheet/BottomSheetMenu';
import {DirectoryRuleSheet} from '@/components/sheet/DirectoryRuleSheet';
import {BatchBar} from '@/ui/batch/BatchBar';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {Badge, type BadgeTone} from '@/ui/badge/Badge';
import {coreT} from '@/i18n/core';
import {useTheme} from '@/theme/ThemeProvider';
import {type VfsFileManagerController} from '@/lib/hooks/useVfsFileManager';
import {TemplatePullButton} from './TemplatePullButton';
import {TemplatePushButton} from './TemplatePushButton';
import {VfsPromptModal} from './VfsPromptModal';
import {VfsMoveDirPicker} from './VfsMoveDirPicker';
import {vfsFileManagerStyles} from './styles';

/** 导入/导出菜单同源常量：一份 items 两处引用（行菜单 / more 菜单），分派侧各自接线。 */
const IMPORT_MENU_ITEM: SheetMenuItem = {label: coreT({key: "ui.common.import"}), action: 'import'};
const EXPORT_MENU_ITEM: SheetMenuItem = {label: coreT({key: "ui.common.export"}), action: 'export'};

/** 导入形式选择 sheet 的标题与三项（spec D5 mobile 形态）。 */
const IMPORT_FORM_SHEET_TITLE = coreT({key: "ui.common.import"});
const IMPORT_FORM_SHEET_ITEMS: SheetMenuItem[] = [
    {label: coreT({key: "ui.vfs.import_kind_file"}), action: 'file'},
    {label: coreT({key: "ui.vfs.import_kind_zip"}), action: 'zip'},
    {label: coreT({key: "ui.vfs.import_kind_card"}), action: 'character-card'},
];

/** 行徽标 tone → Badge tone（纳入/跟随/中性三态，soft 容器色对）。 */
const BADGE_TONES: Record<'in' | 'follow' | 'muted', BadgeTone> = {in: 'primary', follow: 'warning', muted: 'neutral'};

type Props = {
    readonly fm: VfsFileManagerController;
};

export function VfsFileManager({fm}: Props) {
    const {tokens} = useTheme();
    const styles = vfsFileManagerStyles;

    // 无 workplace（非工作区域，如技能目录）时隐藏纳入/目录规则/角色卡/ZIP 导入导出菜单
    // （技能包的导入导出在技能管理页提供）；readOnly 模式下整体置空（无任何入口可打开）。
    // dir 分支的「导入」「导出」与 more 菜单同源常量；file 分支新增「导出」（同样包在
    // workplace 门控内——技能详情页不传 workplace，不能在那里泄漏导出入口）。
    let entityMenuItems: SheetMenuItem[];
    if (fm.readOnly || !fm.menuRow) {
        entityMenuItems = [];
    } else if (fm.menuRow.kind === 'dir') {
        entityMenuItems = [
            ...(fm.hasWorkplace ? [EXPORT_MENU_ITEM, IMPORT_MENU_ITEM, {label: coreT({key: "ui.vfs.menu_status_change"}), action: 'toggle-include'}] : []),
            {label: coreT({key: "ui.common.rename"}), action: 'rename'},
            {label: coreT({key: "ui.common.delete"}), action: 'delete', danger: true},
        ];
    } else {
        entityMenuItems = [
            ...(fm.hasWorkplace ? [EXPORT_MENU_ITEM, {label: coreT({key: "ui.vfs.menu_status_change"}), action: 'toggle-include'}] : []),
            {label: coreT({key: "ui.common.rename"}), action: 'rename'},
            {label: coreT({key: "ui.common.delete"}), action: 'delete', danger: true},
        ];
    }

    let moreMenuItems: SheetMenuItem[];
    if (fm.readOnly) {
        moreMenuItems = [];
    } else {
        moreMenuItems = [
            {label: coreT({key: "ui.vfs.menu_create_directory"}), action: 'create-directory'},
            {label: coreT({key: "ui.vfs.create_file"}), action: 'create-file'},
            ...(fm.hasWorkplace ? [IMPORT_MENU_ITEM, EXPORT_MENU_ITEM, {label: coreT({key: "ui.vfs.menu_directory_rule"}), action: 'directory-rule'}] : []),
        ];
    }

    /** 导入形式 sheet 的 items：readOnly 下必须为空（只读屏不留任何写入口）。 */
    const importFormSheetItems: SheetMenuItem[] = fm.readOnly ? [] : IMPORT_FORM_SHEET_ITEMS;

    return (
        <View style={[styles.root, {backgroundColor: tokens.background}]}>
            <View style={[styles.header, {borderBottomColor: tokens.border}]}>
                <View style={styles.navGroup}>
                    <Pressable disabled={!fm.canGoUp} accessibilityLabel={coreT({key: "ui.vfs.parent_dir_aria"})} onPress={fm.actions.onGoUp} style={[styles.iconBtn, !fm.canGoUp && styles.iconBtnDisabled]}>
                        <ParentDirIcon color={fm.canGoUp ? tokens.primary : tokens.textSecondary} />
                    </Pressable>
                    <Text testID="vfs-current-path" style={[styles.path, {color: tokens.text}]} numberOfLines={1} ellipsizeMode="middle">
                        {fm.pathText}
                    </Text>
                </View>
                <View style={styles.toolbarActions}>
                    {fm.pull ? <TemplatePullButton iconOnly busy={fm.pull.busy} onPress={fm.pull.onPress} /> : null}
                    {fm.push ? <TemplatePushButton iconOnly busy={fm.push.busy} onPress={fm.push.onPress} /> : null}
                    {!fm.readOnly ? (
                        <Pressable testID="vfs-more-action" accessibilityLabel={coreT({key: "ui.vfs.more_actions_aria"})} onPress={fm.actions.onMoreOpen} style={styles.iconBtn}>
                            <Text style={[styles.moreGlyph, {color: tokens.text}]}>⋯</Text>
                        </Pressable>
                    ) : null}
                </View>
            </View>

            {fm.batch.active ? (
                <View>
                    <BatchBar
                        selectedCount={fm.batch.selectedCount}
                        onCancel={fm.batch.exit}
                        onDelete={fm.actions.onBatchDelete}
                    />
                    <View style={styles.batchActionsRow}>
                        <Pressable onPress={fm.actions.onBatchMoveOpen} disabled={fm.batch.selectedCount === 0}>
                            <Text style={[styles.batchActionLabel, {color: fm.batch.selectedCount === 0 ? tokens.textTertiary : tokens.primary}]}>
                                {coreT({key: "ui.common.move"})}
                            </Text>
                        </Pressable>
                        <Text style={[styles.batchHint, {color: tokens.textSecondary}]} numberOfLines={1}>
                            {coreT({key: "ui.vfs.batch_hint"})}
                        </Text>
                    </View>
                </View>
            ) : null}

            {fm.loading ? (
                <Text style={[styles.empty, {color: tokens.textSecondary}]}>{coreT({key: "ui.common.loading"})}</Text>
            ) : (
                <FlatList
                    data={fm.rows}
                    keyExtractor={item => item.path}
                    ListEmptyComponent={<Text style={[styles.empty, {color: tokens.textSecondary}]}>{coreT({key: "ui.vfs.empty_dir"})}</Text>}
                    renderItem={({item}) => {
                        const selected = fm.batch.isSelected(item.path);
                        return (
                            <View testID={`vfs-row-${item.name}`} style={[styles.row, {borderBottomColor: tokens.border}]}>
                                {fm.batch.active ? (
                                    <View style={styles.batchCheckCol}>
                                        <BatchCheckbox checked={selected} onToggle={() => fm.actions.onRowToggle(item.path)} accessibilityLabel={item.name} />
                                    </View>
                                ) : null}
                                <Pressable
                                    testID={`vfs-row-item-${item.name}`}
                                    style={styles.item}
                                    onPress={() => {
                                        if (fm.batch.active) {
                                            fm.actions.onRowToggle(item.path);
                                            return;
                                        }
                                        if (item.kind === 'dir') {
                                            fm.actions.onOpenDir(item.path);
                                        } else {
                                            fm.actions.onOpenFile(item.path);
                                        }
                                    }}
                                    onLongPress={
                                        fm.readOnly
                                            ? undefined
                                            : () => {
                                                    fm.actions.onRowLongPress(item.path);
                                                }
                                    }
                                >
                                    <Text style={styles.kind}>{item.kind === 'dir' ? '📁' : '📄'}</Text>
                                    <View style={styles.textBlock}>
                                        <Text style={{color: tokens.text}} numberOfLines={1}>
                                            {item.name}
                                        </Text>
                                        <Text style={[styles.subtitle, {color: tokens.textSecondary}]} numberOfLines={1}>
                                            {item.subtitle}
                                        </Text>
                                    </View>
                                    {item.badge ? <Badge tone={BADGE_TONES[item.badge.tone]} variant="soft">{item.badge.label}</Badge> : null}
                                </Pressable>
                                {fm.batch.active || fm.readOnly ? null : (
                                    <Pressable testID={`vfs-row-menu-${item.name}`} onPress={() => fm.actions.onRowMenuOpen(item.path)} style={styles.menuBtn} hitSlop={8}>
                                        <Text style={[styles.menuGlyph, {color: tokens.textSecondary}]}>⋮</Text>
                                    </Pressable>
                                )}
                            </View>
                        );
                    }}
                />
            )}

            <BottomSheetMenu visible={fm.menuPath != null} items={entityMenuItems} onSelect={fm.actions.onEntityMenuSelect} onClose={fm.actions.onMenuClose} />
            <BottomSheetMenu visible={fm.moreOpen} items={moreMenuItems} onSelect={fm.actions.onMoreMenuSelect} onClose={fm.actions.onMoreClose} />
            <BottomSheetMenu
                visible={!fm.readOnly && fm.importSheetOpen}
                title={IMPORT_FORM_SHEET_TITLE}
                items={importFormSheetItems}
                onSelect={fm.actions.onImportFormSelect}
                onClose={fm.actions.onImportSheetClose}
            />
            <DirectoryRuleSheet
                visible={fm.dirRuleOpen}
                logicalPath={fm.currentPath}
                initial={fm.dirRuleInitial}
                rootRuleLocked={fm.currentPath === fm.rootPath}
                onClose={fm.actions.onDirRuleClose}
                onSave={fm.actions.onDirRuleSave}
            />

            {fm.prompt ? <VfsPromptModal state={fm.prompt} onCancel={fm.actions.onPromptCancel} onSubmit={fm.actions.onPromptSubmit} /> : null}

            <VfsMoveDirPicker
                visible={fm.batch.movePickerOpen}
                scope={fm.scope}
                blockedSourcePaths={fm.movePickerBlockedPaths}
                onClose={fm.actions.onMovePickerClose}
                onConfirmDir={fm.actions.onMovePickerConfirm}
            />
        </View>
    );
}
