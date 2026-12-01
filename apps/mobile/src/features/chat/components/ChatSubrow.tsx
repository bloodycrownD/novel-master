/**
 * 顶栏 subrow 插槽的内容：非批量态 = 会话 | 项目工作区 胶囊标签 + 右侧「新建会话」图标 + 多选开关；
 * 批量态 = 标签收起（批量时不该切标签），换成 ❌ 退出 + 已选数，右侧是 删除 + 全选开关。
 * 无项目时新建禁用；批量选择时本行保留、新建禁用（批量栏在列表区域顶部，两者不重叠）。
 * 进入会话后整个内容面切换，本行随宿主不再渲染。
 */
import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {BatchActions, BatchExit} from '@/ui/batch/BatchActions';
import {useTheme} from '@/ui/theme/ThemeContext';
import {coreT} from '@/i18n/core';
import {IconButton} from '@/ui/button/IconButton';
import {Tabs} from '@/ui/tabs/Tabs';

type Props = {
    value: 'sessions' | 'projects';
    onChange: (value: 'sessions' | 'projects') => void;
    batchActive: boolean;
    /** 无项目时标签切换与新建都不可用。 */
    hasProject: boolean;
    onCreateSession: () => void;
    selectedCount: number;
    allSelected: boolean;
    onEnterBatch: () => void;
    onExitBatch: () => void;
    onSelectAll: () => void;
    onBatchDeleteRequest: () => void;
};

/** Tabs 的 testID 按 option value 拼接；spec 的第二个 testID 是 chat-tabs-workspace，内部映射，props 面保持面板分支值。 */
type SubrowTab = 'sessions' | 'workspace';

export function ChatSubrow({value, onChange, batchActive, hasProject, onCreateSession, selectedCount, allSelected, onEnterBatch, onExitBatch, onSelectAll, onBatchDeleteRequest}: Props) {
    const {tokens} = useTheme();
    const tab: SubrowTab = value === 'projects' ? 'workspace' : 'sessions';
    return (
        <View style={styles.row}>
            {batchActive ? (
                <>
                    <BatchExit onExit={onExitBatch} />
                    <Text style={[styles.count, {color: tokens.text}]} testID="chat-batch-count">
                        {coreT({key: 'ui.common.selected_count', params: {count: String(selectedCount)}})}
                    </Text>
                </>
            ) : (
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
            )}
            <BatchActions
                batchActive={batchActive}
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
});
