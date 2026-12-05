import React, {useCallback} from 'react';
import {FlatList, StyleSheet, View} from 'react-native';
import {Portal, Text} from 'react-native-paper';
import type {ChatProject} from '@novel-master/core/chat';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {coreT} from '@/i18n/core';
import {BatchActionCapsule} from '@/ui/batch/BatchActionCapsule';
import {BatchHeader} from '@/ui/batch/BatchHeader';
import {Drawer} from '@/ui/drawer/Drawer';
import {ConfirmDialog} from '@/ui/dialog/ConfirmDialog';
import {TextInputDialog} from '@/ui/dialog/TextInputDialog';
import {IconButton} from '@/ui/button/IconButton';
import {MainTabBarMetrics} from '@/ui/main-tab-bar-metrics';
import {useTheme} from '@/ui/theme/ThemeContext';
import {type ProjectDrawerParams, type ProjectMenuAction, useProjectDrawer} from '@/lib/hooks/projects/use-project-drawer';
import {ProjectRow} from '@/lib/components/projects/ProjectRow';

/**
 * 项目侧边栏。行尾 Menu 走 Portal：侧边栏自身是 RN Modal（独立窗口），
 * 所以内部要再挂一层 Portal.Host，否则菜单会渲染到根宿主、被侧边栏盖住；
 * 两个弹窗自带全屏窗口（DialogWindow），不依赖这层宿主。
 * 批量态的底部操作胶囊画在面板内部底边：弹层盖住了主导航，不占全局胶囊位。
 */
export function ProjectDrawer(params: ProjectDrawerParams) {
    const {tokens} = useTheme();
    const insets = useSafeAreaInsets();
    const {visible, projects, currentProjectId, onClose, onSelect} = params;
    const drawer = useProjectDrawer(params);
    const {batch, menuProjectId, setMenuProjectId, copyingIds} = drawer;
    // 删除确认文案：单个项目带项目名，批量带数量；没有待删项不弹确认框。
    let confirmMessage: string | undefined;
    if (drawer.deleteIds != null && drawer.deleteIds.length > 0) {
        if (drawer.deleteIds.length === 1) {
            confirmMessage = coreT({key: 'ui.project.delete_confirm_named', params: {name: projects.find(project => project.id === drawer.deleteIds?.[0])?.name ?? ''}});
        } else {
            confirmMessage = coreT({key: 'ui.project.delete_batch_confirm', params: {count: String(drawer.deleteIds.length)}});
        }
    }

    const renderItem = useCallback(({item}: {item: ChatProject}) => (
        <ProjectRow
            project={item}
            isCurrent={item.id === currentProjectId}
            batchActive={batch.active}
            selected={batch.isSelected(item.id)}
            copying={copyingIds.has(item.id)}
            menuOpen={menuProjectId === item.id}
            onPress={() =>
                Promise.resolve(onSelect(item.id)).catch(() => undefined)
            }
            // 长按进多选并勾上按中的这条（与会话行 / 文件行同款）；批量态长按不响应。
            onLongPress={() => {
                if (!batch.active) {
                    drawer.enterBatch();
                    batch.toggle(item.id);
                }
            }}
            onToggle={() => batch.toggle(item.id)}
            onOpenMenu={() => setMenuProjectId(item.id)}
            onMenuDismiss={() => setMenuProjectId(undefined)}
            onMenuSelect={(action: ProjectMenuAction) =>
                drawer.selectMenuAction(item.id, action)
            }
        />
    ), [currentProjectId, copyingIds, batch, menuProjectId, setMenuProjectId, drawer, onSelect]);

    // 弹层是 RN Modal 独立窗口，量不到系统安全区：底部胶囊画在面板内部底边，
    // 按同样的留白口径（MainTabBarMetrics）给列表末尾让位。
    const drawerInset = Math.max(insets.bottom, 8);

    return (
        <Drawer open={visible} onClose={onClose} testID="project-drawer" panelStyle={{backgroundColor: tokens.background}}>
            <Portal.Host>
                <View style={[styles.body, {paddingTop: insets.top}]}>
                    <View style={[styles.header, !batch.active && styles.headerIndent]}>
                        {batch.active ? null : (
                            <>
                                <View style={[styles.titleTag, {backgroundColor: tokens.primaryContainer}]}>
                                    <Text variant="titleMedium" style={{color: tokens.onPrimaryContainer, fontWeight: '600'}}>
                                        {coreT({key: 'ui.project.title'})}
                                    </Text>
                                </View>
                                <View style={styles.grow} />
                            </>
                        )}
                        <BatchHeader
                            batching={batch.active}
                            selectedCount={batch.selectedCount}
                            allSelected={drawer.allSelected}
                            onExit={batch.exit}
                            onSelectAll={drawer.selectAll}
                            exitTestID="project-batch-exit"
                            countTestID="project-batch-count"
                            selectAllTestID="project-batch-select-all"
                        >
                            <IconButton
                                line="plus-square"
                                tone="primary"
                                onPress={drawer.openCreate}
                                accessibilityLabel={coreT({key: 'ui.common.new'})}
                                testID="project-drawer-new"
                            />
                        </BatchHeader>
                    </View>
                    <FlatList
                        data={projects}
                        renderItem={renderItem}
                        keyExtractor={project => project.id}
                        ListEmptyComponent={
                            <Text
                                variant="bodyMedium"
                                style={[styles.empty, {color: tokens.textSecondary}]}
                                testID="project-drawer-empty"
                            >
                                {coreT({key: 'ui.project.empty_mobile'})}
                            </Text>
                        }
                        contentContainerStyle={[styles.listContent, {paddingBottom: batch.active ? MainTabBarMetrics.bottomClearance(drawerInset) : drawerInset}]}
                        keyboardShouldPersistTaps="handled"
                    />
                    {batch.active ? (
                        <BatchActionCapsule
                            testIDPrefix="project-batch"
                            insetsBottom={drawerInset}
                            actions={[
                                {key: 'delete', label: coreT({key: 'ui.common.delete'}), line: 'trash', danger: true, disabled: batch.selectedCount === 0, onPress: () => drawer.askDelete([...batch.selectedIds])},
                                {key: 'copy', label: coreT({key: 'ui.common.copy'}), line: 'copy', disabled: batch.selectedCount === 0, onPress: drawer.copySelected},
                            ]}
                        />
                    ) : null}
                </View>
                <ConfirmDialog
                    visible={drawer.deleteIds != null}
                    title={coreT({key: 'ui.common.confirm_delete'})}
                    message={confirmMessage}
                    danger
                    loading={drawer.submitting}
                    onConfirm={() =>
                        drawer.confirmDelete().catch(() => undefined)
                    }
                    onCancel={() => drawer.askDelete(null)}
                    testID="project-delete-confirm"
                />
                <TextInputDialog
                    visible={drawer.namePrompt != null}
                    title={
                        drawer.namePrompt?.mode === 'rename'
                            ? coreT({key: 'ui.project.rename_title'})
                            : coreT({key: 'ui.project.new_title'})
                    }
                    label={coreT({key: 'ui.project.name_label'})}
                    placeholder={coreT({key: 'ui.project.name_placeholder'})}
                    initialValue={
                        drawer.namePrompt?.mode === 'rename'
                            ? drawer.namePrompt.initialName
                            : ''
                    }
                    confirmLabel={
                        drawer.namePrompt?.mode === 'rename'
                            ? coreT({key: 'ui.common.save'})
                            : coreT({key: 'ui.common.create'})
                    }
                    loading={drawer.submitting}
                    onSubmit={value =>
                        drawer.submitName(value).catch(() => undefined)
                    }
                    onCancel={drawer.cancelNamePrompt}
                    testID="project-name-dialog"
                />
            </Portal.Host>
        </Drawer>
    );
}

const styles = StyleSheet.create({
    body: {
        flex: 1,
    },
    header: {
        minHeight: 56,
        paddingLeft: 8,
        flexDirection: 'row',
        alignItems: 'center',
    },
    // 非批量态左侧是标题标签，多选态整行让给 BatchHeader（✕ + 已选数 + 全选）。
    headerIndent: {
        paddingLeft: 16,
    },
    // 标题是主色浅底的标签胶囊，宽度随文字。
    titleTag: {
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 20,
    },
    grow: {
        flex: 1,
    },
    listContent: {
        paddingHorizontal: 12,
        paddingTop: 4,
    },
    empty: {
        textAlign: 'center',
        marginTop: 32,
    },
});
