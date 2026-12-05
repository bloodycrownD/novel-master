/**
 * 对话页头部两行的内容，按 slot 分两次渲染（AppHeader 各放一处）：
 * - slot="tabs"（第一行）：胶囊标签切换器；右侧紧跟着 AppHeader 自己的主题 / 侧边栏按钮。
 *   批量态不消失，只禁用变淡。
 * - slot="actions"（第二行）：左侧标题位，右侧按钮组（主题色）。普通态右上角只剩新建一颗
 *   按钮：会话标签 = 新建会话；项目工作区 = 新建文件 / 新建目录（浮层菜单，动作经宿主
 *   转发给文件浏览器句柄），浏览器未挂载（无项目）不渲染。批量态整段由 BatchHeader
 *   接管：✕ + 已选数 + 全选开关；批量操作（删除 / 移动 / 复制 / 更多）在底部的
 *   BatchActionCapsule（宿主渲染）。
 * 标题位：传了 crumbs（项目工作区且浏览器已挂载）时渲染面包屑「项目名 / 一级 / 当前级」，
 * 点某一级跳回该目录；否则是纯标题。
 * 进入会话后整个内容面切换，本行随宿主不再渲染。
 */
import React, {type ReactNode} from 'react';

import {StyleSheet, View} from 'react-native';
import {VfsCrumbs} from '@/ui/vfs-file-manager/VfsCrumbs';
import {type VfsCrumb} from '@/lib/hooks/vfs/types';
import {BatchHeader} from '@/ui/batch/BatchHeader';
import {IconButton} from '@/ui/button/IconButton';
import {PopoverMenu, type PopoverMenuItem} from '@/ui/popover-menu/PopoverMenu';
import {coreT} from '@/i18n/core';
import {Tabs} from '@/ui/tabs/Tabs';

/** 文件域标签行按钮组：浏览器未挂载（hasBrowser=false）新建整体不渲染（无项目时 ref 为 null，点了只会静默无反应）。 */
type FileToolbarProps = {
    /** 文件浏览器已挂载且快照已送达（宿主的 projectVfsState != null）。 */
    hasBrowser: boolean;
    /** 新建按钮点开的浮窗菜单（新建文件 / 新建目录）：显隐、条目与动作都在宿主。 */
    createMenu: {visible: boolean; open: () => void; onClose: () => void; items: ReadonlyArray<PopoverMenuItem>};
};

/** 文件域批量头部模型（handle.batch 的镜像）；批量操作在底部胶囊，头部只剩全选与退出。 */
type FileBatchProps = {
    active: boolean;
    count: number;
    allSelected: boolean;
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
    onExitBatch: () => void;
    onSelectAll: () => void;
    /** 项目工作区标签的文件域按钮组。 */
    fileToolbar: FileToolbarProps;
    /** 文件域批量头部（文件批量态替换会话批量头部）。 */
    fileBatch: FileBatchProps;
};

/** Tabs 的 testID 按 option value 拼接；spec 的第二个 testID 是 chat-tabs-workspace，内部映射，props 面保持面板分支值。 */
type SubrowTab = 'sessions' | 'workspace';

export function ChatSubrow({slot = 'whole', title = '', crumbs, onGoTo, value, onChange, batchActive, hasProject, onCreateSession, selectedCount, allSelected, onExitBatch, onSelectAll, fileToolbar, fileBatch}: Props) {
    const fileBatchShown = fileBatch.active;
    const sessionBatchShown = batchActive && !fileBatchShown;
    const batching = fileBatchShown || sessionBatchShown;
    const tab: SubrowTab = value === 'projects' ? 'workspace' : 'sessions';
    // 标签开关常驻左侧：批量态不消失，只变淡禁用（否则那一行空落落的）。
    const tabs = (
        <View style={styles.tabs}>
            <Tabs<SubrowTab>
                options={[
                    {value: 'sessions', label: coreT({key: 'ui.nav.chat'})},
                    {value: 'workspace', label: coreT({key: 'ui.nav.project_workspace_title'})},
                ]}
                value={tab}
                onChange={next => onChange(next === 'workspace' ? 'projects' : 'sessions')}
                testIDPrefix="chat-tabs"
                variant="card"
                disabled={batching}
            />
        </View>
    );

    if (slot === 'tabs') {
        return <View style={styles.tabsRow}>{tabs}</View>;
    }

    if (batching) {
        return (
            <View style={slot === 'actions' ? styles.titleRow : styles.row}>
                {slot === 'whole' ? tabs : null}
                <BatchHeader
                    batching
                    selectedCount={fileBatchShown ? fileBatch.count : selectedCount}
                    allSelected={fileBatchShown ? fileBatch.allSelected : allSelected}
                    onExit={fileBatchShown ? fileBatch.onExit : onExitBatch}
                    onSelectAll={fileBatchShown ? fileBatch.onSelectAll : onSelectAll}
                    exitTestID={fileBatchShown ? 'chat-file-batch-exit' : 'chat-session-batch-exit'}
                    countTestID="chat-batch-count"
                    selectAllTestID={fileBatchShown ? 'chat-file-batch-select-all' : 'chat-session-batch-select-all'}
                />
            </View>
        );
    }

    // 标题位：有面包屑渲染「📁 项目名 / 一级 / 当前级」（项目名与中间各级可点，当前级高亮），
    // 否则是纯标题。整条路径是一个 Text：嵌套段各自可点，超长时在中间省略。
    // 普通态右上角只剩新建一颗：会话标签 = 新建会话；项目工作区 = 新建文件 / 目录（浮层菜单）。
    let right: ReactNode;
    if (value === 'projects') {
        right = fileToolbar.hasBrowser ? (
            <PopoverMenu visible={fileToolbar.createMenu.visible} onClose={fileToolbar.createMenu.onClose} items={fileToolbar.createMenu.items} testID="chat-new-entry-menu">
                <IconButton line="plus-square" tone="primary" onPress={fileToolbar.createMenu.open} accessibilityLabel={coreT({key: 'ui.common.new'})} testID="chat-new-entry" />
            </PopoverMenu>
        ) : null;
    } else {
        right = (
            <IconButton
                line="plus-square"
                tone="primary"
                onPress={onCreateSession}
                disabled={!hasProject}
                accessibilityLabel={coreT({key: 'ui.project.new_session'})}
                testID="chat-new-session"
            />
        );
    }

    return (
        <View style={slot === 'actions' ? styles.titleRow : styles.row}>
            {slot === 'whole' ? tabs : null}
            <View style={styles.heading}>
                <VfsCrumbs title={title} crumbs={crumbs ?? []} onGoTo={onGoTo} />
            </View>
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
    // 标题位吃掉按钮组以外的全部宽度：按钮组才贴右；路径在位内超长时中间省略。
    heading: {flex: 1, minWidth: 0},
    // 不写 flex: 1：它的 flexBasis 是 0，放进纵向容器（标签槽）时高度会塌成 0，胶囊就被钉到零高盒子的顶边、比右侧图标低半格；
    // 只给 grow / shrink、basis 保持 auto，横向（整行）纵向（标签槽）两种父容器里都按内容定尺寸。
    tabs: {flexGrow: 1, flexShrink: 1},
});
