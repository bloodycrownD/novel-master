/**
 * 对话页头部两行的内容，按 slot 分两次渲染（AppHeader 各放一处）：
 * - slot="tabs"（第一行）：胶囊标签切换器；右侧紧跟着 AppHeader 自己的主题 / 侧边栏按钮。批量态不渲染（批量时不该切标签）。
 * - slot="actions"（第二行）：左侧标题位，右侧按钮组（主题色）；会话标签 = 新建会话 + 多选，项目工作区 = 多选
 *   + 更多（更多里含新建目录 / 新建文件
 *  + 更多（更多里含新建目录 / 新建文件；动作经宿主 ref 转发给文件浏览器句柄）；批量 = ❌ + 已选数 + 删除 / 移动 + 全选。
 * 标题位：传了 crumbs（项目工作区且浏览器已挂载）时渲染面包屑「项目名 / 一级 / 当前级」，点某一级跳回该目录；
 * 否则是纯标题。无项目时浏览器未挂载，文件域按钮组整体不渲染。
 * 进入会话后整个内容面切换，本行随宿主不再渲染。
 */
import React, {type ReactNode} from 'react';
import {Dimensions, StyleSheet, Text, View} from 'react-native';
import {IconButton as PaperIconButton, Menu} from 'react-native-paper';
import {type MenuModel} from '@/lib/vfs-file-manager/types';
import {BatchActions, BatchExit} from '@/ui/batch/BatchActions';
import {useTheme} from '@/ui/theme/ThemeContext';
import {coreT} from '@/i18n/core';
import {IconButton} from '@/ui/button/IconButton';
import {Tabs} from '@/ui/tabs/Tabs';
import {type VfsCrumb} from '@/lib/vfs-file-manager/types';

/** 文件域标签行按钮组：浏览器未挂载（hasBrowser=false）三按钮整体不渲染（无项目时 ref 为 null，点了只会静默无反应）；canSelect=false 只隐藏多选；busy 置灰三按钮（传输互斥）；动作由宿主经 ref 调文件浏览器句柄。 */
type FileToolbarProps = {
    /** 文件浏览器已挂载且快照已送达（宿主的 projectVfsState != null）。 */
    hasBrowser: boolean;
    canSelect: boolean;
    busy: boolean;
    onEnterBatch: () => void;
    /** 「更多」菜单模型（hook 持有开关状态）；null = 浏览器只读或未挂载，不渲染 ⋯。 */
    moreMenu: MenuModel | null;
};

/** 「更多」各项的图标（按动作键）；和行尾菜单同一套线框图标。 */
const MORE_MENU_ICONS: Record<string, string> = {'create-directory': 'folder-plus-outline', 'create-file': 'file-plus-outline', import: 'download-outline', export: 'upload-outline', 'directory-rule': 'tune-variant'};

/** 文件域批量头部模型（handle.batch 的镜像）：move / remove 在无勾选时置灰（canMove=false）。 */
type FileBatchProps = {
    active: boolean;
    count: number;
    canMove: boolean;
    allSelected: boolean;
    onMove: () => void;
    onRemove: () => void;
    onSelectAll: () => void;
    onExit: () => void;
};

type Props = {
    /** 渲染哪一行：tabs = 标签行，actions = 标题行；不传 = 整行（标签在左、按钮在右）。 */
    slot?: 'tabs' | 'actions' | 'whole';
    /** 标题行的标题（无面包屑时显示）；split 形态下由 AppHeader 注入项目名。 */
    title?: string;
    /** 项目工作区的面包屑（根以下各级）；传了就以面包屑代替标题。 */
    crumbs?: readonly VfsCrumb[];
    onGoTo?: (path: string) => void;
    value: 'sessions' | 'projects';
    onChange: (value: 'sessions' | 'projects') => void;
    /** 合成布尔：会话批量 ‖ 文件批量；批量态下不渲染 Tabs。 */
    batchActive: boolean;
    /** 无项目时新建禁用，标签仍可切。 */
    hasProject: boolean;
    onCreateSession: () => void;
    selectedCount: number;
    allSelected: boolean;
    onEnterBatch: () => void;
    onExitBatch: () => void;
    onSelectAll: () => void;
    onBatchDeleteRequest: () => void;
    /** 项目工作区标签的文件域按钮组（两个按钮都是主题色）。 */
    fileToolbar: FileToolbarProps;
    /** 文件域批量头部（文件批量态替换会话批量头部）。 */
    fileBatch: FileBatchProps;
};

/** Tabs 的 testID 按 option value 拼接；spec 的第二个 testID 是 chat-tabs-workspace，内部映射，props 面保持面板分支值。 */
type SubrowTab = 'sessions' | 'workspace';

function selectedCountText(count: number): string {
    return coreT({key: 'ui.common.selected_count', params: {count: String(count)}});
}

export function ChatSubrow({slot = 'whole', title = '', crumbs, onGoTo, value, onChange, batchActive, hasProject, onCreateSession, selectedCount, allSelected, onEnterBatch, onExitBatch, onSelectAll, onBatchDeleteRequest, fileToolbar, fileBatch}: Props) {
    const {tokens} = useTheme();
    const moreModel = fileToolbar.moreMenu;
    const tab: SubrowTab = value === 'projects' ? 'workspace' : 'sessions';
    const fileBatchShown = fileBatch.active;
    const sessionBatchShown = batchActive && !fileBatchShown;

    let left: ReactNode;
    let right: ReactNode;
    if (fileBatchShown) {
        left = (
            <>
                <BatchExit onExit={fileBatch.onExit} testID="chat-file-batch-exit" />
                <Text style={[styles.count, {color: tokens.text}]} testID="chat-batch-count">
                    {selectedCountText(fileBatch.count)}
                </Text>
            </>
        );
        right = (
            <View style={styles.actions}>
                <IconButton icon="folder-move-outline" tone="primary" onPress={fileBatch.onMove} disabled={!fileBatch.canMove} accessibilityLabel={coreT({key: 'ui.common.move'})} testID="chat-file-batch-move" />
                <IconButton icon="delete-outline" tone="primary" onPress={fileBatch.onRemove} disabled={!fileBatch.canMove} accessibilityLabel={coreT({key: 'ui.common.delete'})} testID="chat-file-batch-delete" />
                <IconButton
                    icon={fileBatch.allSelected ? 'checkbox-multiple-marked-outline' : 'checkbox-multiple-blank-outline'}
                    tone="primary"
                    onPress={fileBatch.onSelectAll}
                    accessibilityLabel={fileBatch.allSelected ? coreT({key: 'ui.common.select_none'}) : coreT({key: 'ui.common.select_all'})}
                    testID="chat-file-batch-select-all"
                />
            </View>
        );
    } else if (sessionBatchShown) {
        left = (
            <>
                <BatchExit onExit={onExitBatch} />
                <Text style={[styles.count, {color: tokens.text}]} testID="chat-batch-count">
                    {selectedCountText(selectedCount)}
                </Text>
            </>
        );
        right = (
            <BatchActions
                batchActive
                selectedCount={selectedCount}
                allSelected={allSelected}
                manageLabel={coreT({key: 'ui.common.manage'})}
                onEnterBatch={onEnterBatch}
                onSelectAll={onSelectAll}
                onDelete={onBatchDeleteRequest}
                manageTestID="chat-manage-sessions"
            />
        );
    } else if (value === 'projects') {
        left = (
            <View style={styles.tabs}>
                <Tabs<SubrowTab>
                    options={[
                        {value: 'sessions', label: coreT({key: 'ui.nav.chat'})},
                        {value: 'workspace', label: coreT({key: 'ui.nav.project_workspace_title'})},
                    ]}
                    value={tab}
                    onChange={next => onChange(next === 'workspace' ? 'projects' : 'sessions')}
                    testIDPrefix="chat-tabs"
                />
            </View>
        );
        right = fileToolbar.hasBrowser ? (
            <View style={styles.actions}>
                {fileToolbar.canSelect ? (
                    <IconButton icon="checkbox-multiple-blank-outline" tone="primary" onPress={fileToolbar.onEnterBatch} disabled={fileToolbar.busy} accessibilityLabel={coreT({key: 'ui.common.manage'})} testID="chat-manage-files" />
                ) : null}
                {moreModel ? (
                    // 锚定浮层菜单（与行尾菜单同款）；paper 的 Menu 会给锚点上下各垫 6，外层限高 40 行高才不跳。
                    <View style={styles.moreSlot}>
                        <Menu
                            visible={moreModel.visible}
                            onDismiss={moreModel.close}
                            contentStyle={{backgroundColor: tokens.surfaceElevated, borderRadius: tokens.menuCornerRadius}}
                            anchor={<IconButton icon="dots-vertical" tone="primary" onPress={moreModel.open} disabled={fileToolbar.busy} accessibilityLabel={coreT({key: 'ui.vfs.more_actions_aria'})} testID="chat-more-actions" />}
                        >
                            {moreModel.items.map(item => (
                                <Menu.Item
                                    key={item.key}
                                    dense
                                    // MD2 主题下 Menu.Item 的图标色写死为文字色的淡化，传节点才能取主题色。
                                    leadingIcon={() => <PaperIconButton icon={MORE_MENU_ICONS[item.key] ?? 'help-circle-outline'} iconColor={tokens.primary} size={20} style={styles.menuIcon} />}
                                    disabled={item.disabled}
                                    // 带 subMenu 的项（导入形式）不关父菜单：子列表的 sheet 盖在上面，收起时连父菜单一起关（hook 的 close）。
                                    onPress={() => {
                                        if (item.subMenu) {
                                            item.subMenu.open();
                                            return;
                                        }
                                        // 普通项：先收菜单再派发动作（受控的 Menu 不会自己收，动作弹出的对话框关掉后菜单会露出来）。
                                        moreModel.close();
                                        moreModel.onSelect(item.key);
                                    }}
                                    title={item.label}
                                    titleStyle={{color: tokens.text}}
                                />
                            ))}
                        </Menu>
                    </View>
                ) : null}
            </View>
        ) : null;
    } else {
        left = (
            <View style={styles.tabs}>
                <Tabs<SubrowTab>
                    options={[
                        {value: 'sessions', label: coreT({key: 'ui.nav.chat'})},
                        {value: 'workspace', label: coreT({key: 'ui.nav.project_workspace_title'})},
                    ]}
                    value={tab}
                    onChange={next => onChange(next === 'workspace' ? 'projects' : 'sessions')}
                    testIDPrefix="chat-tabs"
                />
            </View>
        );
        right = (
            <BatchActions
                batchActive={false}
                selectedCount={selectedCount}
                allSelected={allSelected}
                manageLabel={coreT({key: 'ui.common.manage'})}
                onEnterBatch={onEnterBatch}
                onSelectAll={onSelectAll}
                onDelete={onBatchDeleteRequest}
                manageTestID="chat-manage-sessions"
            >
                <IconButton
                    icon="chat-plus-outline"
                    tone="primary"
                    onPress={onCreateSession}
                    disabled={!hasProject}
                    accessibilityLabel={coreT({key: 'ui.project.new_session'})}
                    testID="chat-new-session"
                />
            </BatchActions>
        );
    }

    // 标题位（非批量）：有面包屑渲染「📁 项目名 / 一级 / 当前级」（项目名与中间各级可点，当前级高亮），否则纯标题。
    // 整条路径是一个 Text：嵌套段各自可点，超长时在中间省略。
    let heading: ReactNode;
    if (fileBatchShown || sessionBatchShown) {
        heading = left;
    } else {
        const folderIcon = <PaperIconButton icon="folder-open-outline" size={18} iconColor={tokens.primary} onPress={() => onGoTo?.('/')} accessibilityLabel={coreT({key: 'ui.vfs.parent_dir_aria'})} style={styles.folderIcon} />;
        const parts: ReactNode[] = [
            <Text key="root" onPress={() => onGoTo?.('/')} style={{color: tokens.textSecondary}} testID="chat-crumb-root">
                {title}
            </Text>,
        ];
        const trail = crumbs ?? [];
        for (const [i, crumb] of trail.entries()) {
            const last = i === trail.length - 1;
            parts.push(
                <Text key={`sep-${crumb.path}`} style={{color: tokens.textTertiary}}>
                    {' / '}
                </Text>,
                <Text key={crumb.path} onPress={last ? undefined : () => onGoTo?.(crumb.path)} style={{color: tokens.textSecondary}} testID={`chat-crumb-${crumb.label}`}>
                    {crumb.label}
                </Text>,
            );
        }
        heading =
            trail.length > 0 ? (
                <View style={styles.crumbs} accessibilityRole="header" accessibilityLabel={title}>
                    {folderIcon}
                    <Text style={[styles.crumb, {color: tokens.text}]} numberOfLines={1} ellipsizeMode="middle">
                        {parts}
                    </Text>
                </View>
            ) : (
                <View style={styles.crumbs} accessibilityRole="header" accessibilityLabel={title}>
                    {folderIcon}
                    <Text style={[styles.crumb, {color: tokens.textSecondary}]} numberOfLines={1}>
                        {title}
                    </Text>
                </View>
            );
    }
    if (slot === 'tabs') {
        return fileBatchShown || sessionBatchShown ? null : <View style={styles.tabsRow}>{left}</View>;
    }

    return (
        <View style={slot === 'actions' ? styles.titleRow : styles.row}>
            {slot === 'whole' && !(fileBatchShown || sessionBatchShown) ? left : null}
            <View style={styles.heading}>{heading}</View>
            {right}
        </View>
    );
}

const styles = StyleSheet.create({
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 16,
        paddingTop: 2,
        paddingBottom: 8,
    },
    tabsRow: {paddingHorizontal: 16},
    // 内容区仍占 58（48 + 原 10 的底留白），但不再整体上抬：标题与按钮在两行之间垂直居中。
    titleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 8,
        // 顶部补 14：文字在行框里天然偏上，补完才落在「标签行底 → 首张卡片顶」这段的正中。
        paddingTop: 14,
        minHeight: 64,
    },
    title: {flex: 1, fontSize: 15, fontWeight: '600'},
    // 标题位吃掉按钮组以外的全部宽度：按钮组才贴右；路径在位内超长时中间省略。
    heading: {flex: 1, minWidth: 0},
    // 面包屑最多占屏宽的 2/3：再长在中间省略；按钮组仍贴右。
    // flexShrink：标题位比 2/3 屏还窄时跟着收，不会压到右侧按钮组。
    crumbs: {flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: 8, flexShrink: 1, maxWidth: Math.round(Dimensions.get('window').width * (2 / 3))},
    crumb: {flexShrink: 1, fontSize: 15, fontWeight: '600', includeFontPadding: false},
    folderIcon: {margin: 0, width: 24},
    tabs: {flex: 1},
    count: {flex: 1, marginLeft: 12, fontSize: 15, fontWeight: '600'},
    actions: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    moreSlot: {height: 40, justifyContent: 'center'},
    menuIcon: {margin: 0, width: 28},
});
