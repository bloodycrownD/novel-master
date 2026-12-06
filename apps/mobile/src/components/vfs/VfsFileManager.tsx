/**
 * VFS 文件浏览器纯组件：顶栏 + 卡片列表（VfsRow）+ 菜单装配。只收控制器 hook
 * （lib/hooks/vfs/useVfsFileManager）给出的状态与动作，不持有业务状态、不碰
 * service / runtime。actionsInHost 为 true 时（项目工作区标签）右上角只剩宿主的
 * 新建按钮（plus-square → 浮层菜单），批量条与「更多」由宿主的批量头部 / 底部
 * 操作胶囊承接，自己的导航条只剩返回与路径，「更多」仍由本组件的底部 sheet 承接。
 */
import React, {useCallback, useEffect, useRef} from 'react';
import {FlatList, Pressable, StyleSheet, Text, View} from 'react-native';
import {Path} from '@novel-master/core/common';
import {BottomSheetMenu, type SheetMenuItem} from '@/ui/sheet/BottomSheetMenu';
import {ChoiceDialog} from '@/ui/dialog/ChoiceDialog';
import {ConfirmDialog} from '@/ui/dialog/ConfirmDialog';
import {TextInputDialog} from '@/ui/dialog/TextInputDialog';
import {DirectoryRuleSheet} from '@/components/vfs/DirectoryRuleSheet';
import {BatchBar} from '@/ui/batch/BatchBar';
import {type BatchSelectionView} from '@/components/batch/BatchMode';
import {type BatchCapsuleAction} from '@/ui/batch/BatchActionCapsule';
import {coreT} from '@/i18n/core';
import {EntryNameValidator} from '@novel-master/core/vfs';
import {WorkplaceLabels} from '@novel-master/core/workplace';
import {VfsInclusionCycle} from '@/lib/logic/vfs/vfs-inclusion-cycle';
import {useTheme} from '@/ui/theme/ThemeContext';
import {type LineIconName} from '@/ui/icons/line-icons';
import {type VfsFileManagerController} from '@/lib/hooks/vfs/useVfsFileManager';
import {type MenuItem} from '@/lib/hooks/vfs/types';
import {type MappedVfsRow} from '@/lib/common/vfs-row-mapper';
import {ParentDirIcon, SyncPullIcon, SyncPushIcon} from '@/ui/vfs-file-manager/VfsIcons';
import {VfsRow} from '@/ui/vfs-file-manager/VfsRow';
import {VfsTransferBanner} from '@/ui/vfs-file-manager/VfsTransferBanner';
import {TemplateSyncButton} from '@/ui/vfs-file-manager/TemplateSyncButton';

/** 导入/导出/改名/删除菜单项：一份定义多处引用（行菜单 / more 菜单），分派侧各自接线；图标是单线图标名。 */
const IMPORT_MENU_ITEM: SheetMenuItem = {label: coreT({key: "ui.common.import"}), action: 'import', line: 'import'};
const EXPORT_MENU_ITEM: SheetMenuItem = {label: coreT({key: "ui.common.export"}), action: 'export', line: 'export'};
const RENAME_MENU_ITEM: SheetMenuItem = {label: coreT({key: "ui.common.rename"}), action: 'rename', line: 'edit'};
const DELETE_MENU_ITEM: SheetMenuItem = {label: coreT({key: "ui.common.delete"}), action: 'delete', danger: true, line: 'trash'};

/** 「导入形式」的标题与三项（行菜单 / 「更多」菜单的导入项共用）；图标是单线图标名。 */
const IMPORT_FORM_SHEET_TITLE = coreT({key: "ui.common.import"});
const IMPORT_FORM_CHOICES: ReadonlyArray<{form: string; label: string; line: LineIconName}> = [
    {form: 'file', label: coreT({key: "ui.vfs.import_kind_file"}), line: 'doc'},
    {form: 'zip', label: coreT({key: "ui.vfs.import_kind_zip"}), line: 'package'},
    {form: 'character-card', label: coreT({key: "ui.vfs.import_kind_card"}), line: 'user'},
];

/**
 * 独立成页的文件浏览器接统一多选（BatchMode）的接线单源：勾选状态适配 + 底部操作胶囊。
 * 「全部文件」页与技能文件页是同一种独立页形态（浏览器 hook 直接挂在页面内层组件上），
 * 按「发现第二份就收敛」收进这份；项目工作区（ChatTabScreen）走快照镜像 + 标签行槽位，
 * 接线不同不共用。原住 components/batch 下的独立桥文件，随「components 只放组件」
 * 归位并进它所适配的 controller 的生产组件（lib 进不去：要用 components/batch 的类型）。
 */
// nm-style: keep-public — GlobalTemplateScreen / SkillDetailScreen 两个独立页共用的接线单源
export const VfsBatchBridge = {
    /** VfsBatch 的 selectAll 是「未全选→勾当前目录全部，已全选→清空」，BatchMode 的全选开关按「全部行 ↔ 空数组」二态调 selectRange，正好是同一颗开关。 */
    selection(fm: VfsFileManagerController): BatchSelectionView {
        return {active: fm.batch.active, selectedCount: fm.batch.selectedCount, exit: fm.batch.exit, selectRange: () => fm.batch.selectAll()};
    },
    /** 底部操作胶囊的 删除/移动 两项，顺序与项目工作区文件浏览器一致（没选中置灰；SKILL.md 这类受保护路径由浏览器的 isProtectedPath 在批量删除/移动里拦截）。 */
    capsuleActions(fm: VfsFileManagerController): ReadonlyArray<BatchCapsuleAction> {
        const canOperate = fm.batch.selectedCount > 0;
        return [
            {key: 'delete', label: coreT({key: 'ui.common.delete'}), line: 'trash', danger: true, disabled: !canOperate, onPress: () => fm.handle.batch.remove()},
            {key: 'move', label: coreT({key: 'ui.common.move'}), line: 'folder-move', disabled: !canOperate, onPress: () => fm.handle.batch.move()},
        ];
    },
} as const;

// nm-style: keep-public — 自递归（subMenu 一层嵌套），内联不了
/** MenuModel 的 items 转成 sheet 的 items：key 即 action，subMenu 收一层（叶子不再嵌套）。 */
function toSheetItems(items: readonly MenuItem[]): SheetMenuItem[] {
    return items.map(item => ({
        label: item.label,
        action: item.key,
        ...(item.disabled != null ? {disabled: item.disabled} : {}),
        ...(item.subMenu != null
            ? {
                subMenu: {
                    title: item.label,
                    visible: item.subMenu.visible,
                    items: toSheetItems(item.subMenu.items),
                    open: item.subMenu.open,
                    onSelect: item.subMenu.onSelect,
                    onClose: item.subMenu.close,
                },
            }
            : {}),
    }));
}

/** 选择模式（批量移动的目标目录页，风格稿 skill-forms 3A）：浏览器就是文件浏览器那套，
 * 只列文件夹、不显示文件；被移动项自身子树置灰不可进。「移到这里」胶囊由选择页自己渲染。 */
type Props = {
    readonly fm: VfsFileManagerController;
    /** 动作按钮由宿主标签行承接：不渲染新建 / 更多按钮与批量条（项目工作区标签）。 */
    readonly actionsInHost?: boolean;
    /**
     * 隐藏独立形态顶栏的「⋯ 更多」按钮（技能详情页）：新建入口由宿主顶栏动作位承接，
     * 经 fm.handle.toolbar.moreMenu 的 open / onSelect 走同一条派发链路；sheet 本身仍由
     * moreMenu 状态驱动渲染，宿主开它时不依赖本按钮。
     */
    readonly hideMoreButton?: boolean;
    /** 列表末尾额外留白：底部有悬浮的主导航胶囊时，宿主按它的高度留，末项才不被盖住。 */
    readonly bottomInset?: number;
    /** 选择模式：给被移动项路径集合（只列文件夹 + 子树置灰），浏览宿主不传。 */
    readonly selectBlockedPaths?: readonly string[];
};

export function VfsFileManager({fm, actionsInHost = false, hideMoreButton = false, bottomInset, selectBlockedPaths}: Props) {
    const listRef = useRef<FlatList<MappedVfsRow>>(null);
    // 换目录后回到顶部：列表不再重挂，滚动位置不会自己归零。
    useEffect(() => {
        listRef.current?.scrollToOffset({offset: 0, animated: false});
    }, [fm.currentPath]);
    const {tokens} = useTheme();
    // 选择模式只列文件夹（不显示文件）；命中被移动项自身子树的目录置灰、不可进入。
    const selecting = selectBlockedPaths != null;
    const rows = selecting ? fm.rows.filter(row => row.kind === 'dir') : fm.rows;
    const isBlockedTarget = useCallback((dirPath: string) => (selectBlockedPaths ?? []).some(source => Path.hasPrefix(dirPath, source)), [selectBlockedPaths]);

    // 无 workplace（非工作区域，如技能目录）时隐藏纳入/目录规则/角色卡/ZIP 导入导出菜单
    // （技能包的导入导出在技能管理页提供）；readOnly 模式下整体置空（无任何入口可打开）。
    // dir 分支的「导入」「导出」与 more 菜单同源常量；file 分支新增「导出」（同样包在
    // workplace 门控内——技能详情页不传 workplace，不能在那里泄漏导出入口）。
    // 传输进行中（fm.transfer 非空）导入 / 导出 / 状态变更置灰（spec F.1），改名删除不受影响。
    const transferBusy = fm.transfer != null;
    // 行菜单「导入」项的子菜单：显隐按目标路径精确匹配，不串到别的菜单上。
    const rowImportTarget = fm.menuPath ?? '';
    const rowImportItem: SheetMenuItem = {
        ...IMPORT_MENU_ITEM,
        disabled: transferBusy,
        subMenu: {
            title: IMPORT_FORM_SHEET_TITLE,
            visible: fm.importSheetTarget != null && fm.importSheetTarget === rowImportTarget,
            items: fm.readOnly ? [] : toSheetItems(IMPORT_FORM_CHOICES.map(choice => ({key: choice.form, label: choice.label}))),
            open: () => fm.actions.onImportSheetOpen(rowImportTarget),
            onSelect: fm.actions.onImportFormSelect,
            onClose: fm.actions.onImportSheetClose,
        },
    };
    // 状态切换项的文案写「点下去会变成什么」：目录 开启 ⇄ 关闭；文件 跟随 → 展示 → 隐藏 → 跟随。
    const toggleInclusionLabel = fm.menuRow?.kind === 'dir' ? coreT({key: fm.menuRow.ruleEnabled ? 'ui.common.off' : 'ui.common.on'}) : coreT(WorkplaceLabels.inclusionModeLabel(VfsInclusionCycle.cycledFrom(fm.menuRow?.inclusionMode ?? 'auto')));
    let entityMenuItems: SheetMenuItem[];
    if (fm.readOnly || !fm.menuRow) {
        entityMenuItems = [];
    } else if (fm.menuRow.kind === 'dir') {
        entityMenuItems = [
            ...(fm.hasWorkplace ? [{...EXPORT_MENU_ITEM, disabled: transferBusy}, rowImportItem, {label: toggleInclusionLabel, action: 'toggle-include', disabled: transferBusy, line: 'toggle' as LineIconName}] : []),
            RENAME_MENU_ITEM,
            DELETE_MENU_ITEM,
        ];
    } else {
        entityMenuItems = [
            ...(fm.hasWorkplace ? [{...EXPORT_MENU_ITEM, disabled: transferBusy}, {label: toggleInclusionLabel, action: 'toggle-include', disabled: transferBusy, line: 'toggle' as LineIconName}] : []),
            ...(fm.onOpenFileHistory != null ? [{label: coreT({key: "ui.vfs.menu_file_history"}), action: 'file-history'}] : []),
            RENAME_MENU_ITEM,
            DELETE_MENU_ITEM,
        ];
    }

    const renderItem = ({item}: {item: (typeof fm.rows)[number]}) => {
        let onPress: () => void;
        if (selecting) {
            // 选择模式：置灰目录（被移动项自身子树）不可进入；其余目录点击进入。
            const blocked = isBlockedTarget(item.path);
            onPress = blocked ? () => undefined : () => fm.actions.onOpenDir(item.path);
        } else if (fm.batch.active) {
            onPress = () => fm.actions.onRowToggle(item.path);
        } else if (item.kind === 'dir') {
            onPress = () => fm.actions.onOpenDir(item.path);
        } else {
            onPress = () => fm.actions.onOpenFile(item.path);
        }
        return (
            <VfsRow
                row={item}
                disabled={selecting && isBlockedTarget(item.path)}
                batchActive={fm.batch.active}
                selected={fm.batch.isSelected(item.path)}
                onPress={onPress}
                onLongPress={fm.readOnly ? undefined : () => fm.actions.onRowLongPress(item.path)}
                onMenu={fm.readOnly ? undefined : () => fm.actions.onRowMenuOpen(item.path)}
                menuOpen={fm.menuPath === item.path}
                menuItems={fm.menuPath === item.path ? entityMenuItems : []}
                onMenuSelect={fm.actions.onEntityMenuSelect}
                onMenuClose={fm.actions.onMenuClose}
            />
        );
    };

    const moreMenu = fm.toolbar.moreMenu;
    // 独立形态的「更多」整张单由底部 sheet 承接；宿主形态（actionsInHost）见批量胶囊的「更多」浮层菜单。
    const moreSheetItems = moreMenu != null ? toSheetItems(moreMenu.items) : [];

    return (
        <View style={[styles.root, {backgroundColor: tokens.background}]}>
            {/* 路径与「更多」由宿主标题行承载（actionsInHost）时不画自己的导航栏。 */}
            {actionsInHost ? null : (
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
                    {fm.pull ? <TemplateSyncButton icon={<SyncPullIcon color={tokens.primary} />} label={coreT({key: "ui.vfs.sync_menu_title"})} busy={fm.pull.busy} onPress={fm.pull.onPress} /> : null}
                    {fm.push ? <TemplateSyncButton icon={<SyncPushIcon color={tokens.primary} />} label={coreT({key: "ui.vfs.push_project_title"})} busy={fm.push.busy} onPress={fm.push.onPress} /> : null}
                    {moreMenu != null && !actionsInHost && !hideMoreButton ? (
                        <Pressable testID="vfs-more-action" accessibilityLabel={coreT({key: "ui.vfs.more_actions_aria"})} onPress={moreMenu.open} style={styles.iconBtn}>
                            <Text style={[styles.moreGlyph, {color: tokens.text}]}>⋯</Text>
                        </Pressable>
                    ) : null}
                </View>
            </View>
            )}

            {fm.batch.active && !actionsInHost ? (
                <BatchBar
                    selectedCount={fm.batch.selectedCount}
                    onCancel={fm.batch.exit}
                    onMove={fm.actions.onBatchMoveOpen}
                    onDelete={fm.actions.onBatchDelete}
                    onSelectAll={fm.batch.selectAll}
                    allSelected={fm.batch.allSelected}
                />
            ) : null}

            {fm.transfer != null ? <VfsTransferBanner task={fm.transfer} /> : null}

            {/* 进 / 退目录与刷新时列表不卸载：有内容就一直渲染，等新数据到了整表替换；
                只有首次加载（还没有任何行可显示）才出「加载中」。按 loading 卸载重挂会整屏闪一下。 */}
            <FlatList
                ref={listRef}
                data={rows}
                keyExtractor={item => item.path}
                contentContainerStyle={[styles.listContent, bottomInset != null && bottomInset > 0 ? {paddingBottom: styles.listContent.paddingBottom + bottomInset} : null]}
                ListEmptyComponent={
                    <Text style={[styles.empty, {color: tokens.textSecondary}]}>{coreT({key: fm.loading ? "ui.common.loading" : "ui.vfs.empty_dir"})}</Text>
                }
                renderItem={renderItem}
            />

            {/* 行菜单本身是锚定行尾 ⋯ 的浮层菜单（VfsRow 渲染）；它的「导入形式」三选是屏幕底部升起的选项卡片。 */}
            {/* 「导入形式」三选：居中的选项弹窗（行菜单的「导入」与宿主「更多」里的「导入」共用，按目标路径区分来源）。
                选某项 = 开始导入；点遮罩 / 返回键 = 整体取消，没有「返回上一级」。 */}
            <ChoiceDialog
                visible={fm.importSheetTarget != null && (fm.importSheetTarget === rowImportTarget || (actionsInHost && fm.importSheetTarget === fm.currentPath))}
                title={IMPORT_FORM_SHEET_TITLE}
                items={fm.readOnly ? [] : IMPORT_FORM_CHOICES.map(choice => ({label: choice.label, line: choice.line, testID: `vfs-import-form-${choice.form}`, onPress: () => fm.actions.onImportFormSelect(choice.form)}))}
                onDismiss={fm.actions.onImportSheetClose}
                testID="vfs-import-form"
            />
            {/* more 菜单：独立形态（技能目录等）由这张 sheet 承接；宿主形态由批量胶囊的「更多」浮层菜单承接。 */}
            {moreMenu != null && !actionsInHost ? <BottomSheetMenu visible={moreMenu.visible} items={moreSheetItems} onSelect={moreMenu.onSelect} onClose={moreMenu.close} /> : null}
            <DirectoryRuleSheet
                visible={fm.dirRuleOpen}
                logicalPath={fm.currentPath}
                initial={fm.dirRuleInitial}
                rootRuleLocked={fm.currentPath === fm.rootPath}
                onClose={fm.actions.onDirRuleClose}
                onSave={fm.actions.onDirRuleSave}
            />

            {/* 命名弹窗（新建文件/目录、重命名）：通用 TextInputDialog；条目名校验（与 core
                服务层同规则）内联成红字，不再 toast。 */}
            <TextInputDialog
                visible={fm.prompt != null}
                title={fm.prompt?.title ?? ''}
                placeholder={fm.prompt?.placeholder}
                initialValue={fm.prompt?.defaultValue}
                autoFocus
                validate={value => {
                    const check = EntryNameValidator.validate(value);
                    return check.ok ? undefined : coreT(check.reason);
                }}
                onSubmit={fm.actions.onPromptSubmit}
                onCancel={fm.actions.onPromptCancel}
                testID="vfs-prompt"
            />
            {/* 确认弹窗（批量/单个删除、拉取/推送、导入覆盖确认）：请求由编排壳持有。 */}
            <ConfirmDialog
                visible={fm.confirm != null}
                title={fm.confirm?.title ?? ''}
                message={fm.confirm?.message}
                confirmLabel={fm.confirm?.confirmLabel}
                danger={fm.confirm?.danger}
                onConfirm={fm.actions.onConfirmAccept}
                onCancel={fm.actions.onConfirmCancel}
                testID="vfs-confirm"
            />

            {/* 选择模式的「移到这里」胶囊由选择页自己渲染（按原位置 / 子树置灰）。 */}
        </View>
    );
}

const styles = StyleSheet.create({
    root: {flex: 1},
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 8,
        paddingVertical: 8,
        borderBottomWidth: StyleSheet.hairlineWidth,
    },
    navGroup: {flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8},
    iconBtn: {
        width: 40,
        height: 40,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 10,
    },
    iconBtnDisabled: {opacity: 0.4},
    path: {flex: 1, fontFamily: 'monospace', fontSize: 13},
    toolbarActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
    },
    moreGlyph: {fontSize: 20, lineHeight: 22},
    // 与会话列表同款卡片的左右留白与上下留白。
    listContent: {paddingHorizontal: 16, paddingTop: 8, paddingBottom: 16},
    empty: {textAlign: 'center', marginTop: 32},
});
