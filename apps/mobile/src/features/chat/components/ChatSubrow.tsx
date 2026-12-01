/**
 * 顶栏 subrow 插槽的内容。按标签分形态：
 * - 会话标签：非批量 = 胶囊标签 + 右侧「新建会话」图标 + 多选开关；批量 = ❌ + 已选数 + 删除 + 全选。
 * - 项目工作区标签：非批量 = 胶囊标签 + 右侧 多选 / 新建 / 更多（动作经宿主 ref 转发给文件浏览器句柄）；
 *   文件批量 = ❌ + 已选数 + 移动 + 删除 + 全选。无项目时浏览器未挂载，文件域按钮组整体不渲染。
 * 批量态（会话或文件）收起标签切换器：批量时不该切标签。
 * 无项目时新建会话禁用，标签仍可切。进入会话后整个内容面切换，本行随宿主不再渲染。
 */
import React, {type ReactNode} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {BatchActions, BatchExit} from '@/ui/batch/BatchActions';
import {useTheme} from '@/ui/theme/ThemeContext';
import {coreT} from '@/i18n/core';
import {IconButton} from '@/ui/button/IconButton';
import {Tabs} from '@/ui/tabs/Tabs';

/** 文件域标签行按钮组：浏览器未挂载（hasBrowser=false）三按钮整体不渲染（无项目时 ref 为 null，点了只会静默无反应）；canSelect=false 只隐藏多选；busy 置灰三按钮（传输互斥）；动作由宿主经 ref 调文件浏览器句柄。 */
type FileToolbarProps = {
    /** 文件浏览器已挂载且快照已送达（宿主的 projectVfsState != null）。 */
    hasBrowser: boolean;
    canSelect: boolean;
    busy: boolean;
    onEnterBatch: () => void;
    onNew: () => void;
    onMore: () => void;
};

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
    /** 项目工作区标签的文件域按钮组。 */
    fileToolbar: FileToolbarProps;
    /** 文件域批量头部（文件批量态替换会话批量头部）。 */
    fileBatch: FileBatchProps;
};

/** Tabs 的 testID 按 option value 拼接；spec 的第二个 testID 是 chat-tabs-workspace，内部映射，props 面保持面板分支值。 */
type SubrowTab = 'sessions' | 'workspace';

function selectedCountText(count: number): string {
    return coreT({key: 'ui.common.selected_count', params: {count: String(count)}});
}

export function ChatSubrow({value, onChange, batchActive, hasProject, onCreateSession, selectedCount, allSelected, onEnterBatch, onExitBatch, onSelectAll, onBatchDeleteRequest, fileToolbar, fileBatch}: Props) {
    const {tokens} = useTheme();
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
                <IconButton icon="folder-move-outline" onPress={fileBatch.onMove} disabled={!fileBatch.canMove} accessibilityLabel={coreT({key: 'ui.common.move'})} testID="chat-file-batch-move" />
                <IconButton icon="delete-outline" tone="danger" onPress={fileBatch.onRemove} disabled={!fileBatch.canMove} accessibilityLabel={coreT({key: 'ui.common.delete'})} testID="chat-file-batch-delete" />
                <IconButton
                    icon={fileBatch.allSelected ? 'checkbox-multiple-marked-outline' : 'checkbox-multiple-blank-outline'}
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
                    <IconButton icon="checkbox-multiple-blank-outline" onPress={fileToolbar.onEnterBatch} disabled={fileToolbar.busy} accessibilityLabel={coreT({key: 'ui.common.manage'})} testID="chat-manage-files" />
                ) : null}
                <IconButton icon="plus" onPress={fileToolbar.onNew} disabled={fileToolbar.busy} accessibilityLabel={coreT({key: 'ui.common.new'})} testID="chat-new-entry" />
                <IconButton icon="dots-vertical" onPress={fileToolbar.onMore} disabled={fileToolbar.busy} accessibilityLabel={coreT({key: 'ui.vfs.more_actions_aria'})} testID="chat-more-actions" />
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
                    onPress={onCreateSession}
                    disabled={!hasProject}
                    accessibilityLabel={coreT({key: 'ui.project.new_session'})}
                    testID="chat-new-session"
                />
            </BatchActions>
        );
    }

    return (
        <View style={styles.row}>
            {left}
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
    tabs: {flex: 1},
    count: {flex: 1, marginLeft: 12, fontSize: 15, fontWeight: '600'},
    actions: {
        flexDirection: 'row',
        alignItems: 'center',
    },
});
