import React from 'react';
import {FlatList, StyleSheet, View} from 'react-native';
import {Portal, Text} from 'react-native-paper';
import type {ChatProject} from '@novel-master/core/chat';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {coreT} from '@/i18n/core';
import {BatchActions, BatchExit} from '@/ui/batch/BatchActions';
import {Drawer} from '@/ui/drawer/Drawer';
import {ConfirmDialog} from '@/ui/dialog/ConfirmDialog';
import {TextInputDialog} from '@/ui/dialog/TextInputDialog';
import {IconButton} from '@/ui/button/IconButton';
import {IconPickerSheet} from '@/ui/sheet/IconPickerSheet';
import {ProjectEmojiCatalog} from '@/lib/icons/project-emoji';
import {useTheme} from '@/ui/theme/ThemeContext';
import {type ProjectDrawerParams, type ProjectMenuAction, useProjectDrawer} from '../hooks/use-project-drawer';
import {ProjectRow} from './ProjectRow';

/**
 * 项目侧边栏。行尾 Menu 走 Portal：侧边栏自身是 RN Modal（独立窗口），
 * 所以内部要再挂一层 Portal.Host，否则菜单会渲染到根宿主、被侧边栏盖住；
 * 两个弹窗自带全屏窗口（DialogWindow），不依赖这层宿主。
 */
export function ProjectDrawer(params: ProjectDrawerParams) {
    const {tokens} = useTheme();
    const insets = useSafeAreaInsets();
    const {visible, projects, currentProjectId, onClose, onSelect} = params;
    const drawer = useProjectDrawer(params);
    const {batch, menuProjectId, setMenuProjectId, iconChoices, copyingIds} = drawer;
    const listData = {
        drawer,
        currentProjectId,
        iconChoices,
        copyingIds,
        batchActive: batch.active,
        menuProjectId,
    };
    // 删除确认文案：单个项目带项目名，批量带数量；没有待删项不弹确认框。
    let confirmMessage: string | undefined;
    if (drawer.deleteIds != null && drawer.deleteIds.length > 0) {
        if (drawer.deleteIds.length === 1) {
            confirmMessage = coreT({key: 'ui.project.delete_confirm_named', params: {name: projects.find(project => project.id === drawer.deleteIds?.[0])?.name ?? ''}});
        } else {
            confirmMessage = coreT({key: 'ui.project.delete_batch_confirm', params: {count: String(drawer.deleteIds.length)}});
        }
    }

    return (
        <Drawer open={visible} onClose={onClose} testID="project-drawer" panelStyle={{backgroundColor: tokens.background}}>
            <Portal.Host>
                <View
                    style={[
                        styles.body,
                        {
                            paddingTop: insets.top,
                            paddingBottom: Math.max(insets.bottom, 8),
                        },
                    ]}
                >
                    <View style={[styles.header, !batch.active && styles.headerIndent]}>
                        {batch.active ? <BatchExit onExit={batch.exit} testID="project-batch-exit" /> : null}
                        <Text
                            variant="titleLarge"
                            style={[styles.title, {color: tokens.text}]}
                            testID={batch.active ? 'project-batch-count' : undefined}
                        >
                            {batch.active
                                ? coreT({key: 'ui.common.selected_count', params: {count: String(batch.selectedCount)}})
                                : coreT({key: 'ui.project.title'})}
                        </Text>
                        <BatchActions
                            batchActive={batch.active}
                            selectedCount={batch.selectedCount}
                            allSelected={drawer.allSelected}
                            manageLabel={coreT({key: 'ui.common.manage'})}
                            onEnterBatch={drawer.enterBatch}
                            onSelectAll={drawer.selectAll}
                            onDelete={() => drawer.askDelete([...batch.selectedIds])}
                            manageTestID="project-drawer-manage"
                        >
                            <IconButton
                                icon="plus-circle-outline"
                                onPress={drawer.openCreate}
                                accessibilityLabel={coreT({key: 'ui.common.new'})}
                                testID="project-drawer-new"
                            />
                        </BatchActions>
                    </View>
                    <FlatList
                        data={projects}
                        renderItem={({item}: {item: ChatProject}) => (
                            <ProjectRow
                                project={item}
                                isCurrent={item.id === currentProjectId}
                                iconChoice={iconChoices[item.id]}
                                batchActive={batch.active}
                                selected={batch.isSelected(item.id)}
                                copying={copyingIds.has(item.id)}
                                menuOpen={menuProjectId === item.id}
                                onPress={() =>
                                    Promise.resolve(onSelect(item.id)).catch(() => undefined)
                                }
                                onToggle={() => batch.toggle(item.id)}
                                onOpenMenu={() => setMenuProjectId(item.id)}
                                onMenuDismiss={() => setMenuProjectId(undefined)}
                                onMenuSelect={(action: ProjectMenuAction) =>
                                    drawer.selectMenuAction(item.id, action)
                                }
                            />
                        )}
                        keyExtractor={project => project.id}
                        extraData={listData}
                        ListEmptyComponent={
                            <Text
                                variant="bodyMedium"
                                style={[styles.empty, {color: tokens.textSecondary}]}
                                testID="project-drawer-empty"
                            >
                                {coreT({key: 'ui.project.empty_mobile'})}
                            </Text>
                        }
                        contentContainerStyle={styles.listContent}
                        keyboardShouldPersistTaps="handled"
                    />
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
                <IconPickerSheet
                    visible={drawer.iconPickerProjectId != null}
                    title={coreT({key: 'ui.project.icon_picker_title'})}
                    items={ProjectEmojiCatalog.flat}
                    selected={drawer.iconPickerSelected}
                    searchPlaceholder={coreT({key: 'ui.project.icon_search'})}
                    customLabel={coreT({key: 'ui.project.icon_custom'})}
                    onSelectEmoji={drawer.chooseEmojiIcon}
                    onSelectCustom={drawer.chooseCustomIcon}
                    removeLabel={drawer.iconPickerHasChoice ? coreT({key: 'ui.project.icon_remove'}) : undefined}
                    onRemove={drawer.iconPickerHasChoice ? drawer.removeIconFromPicker : undefined}
                    onClose={drawer.closeIconPicker}
                    testID="project-icon-picker"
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
    },
    // 非批量态左侧没有 ❌，标题要和原来一样留出左边距。
    headerIndent: {
        paddingLeft: 24,
        flexDirection: 'row',
        alignItems: 'center',
    },
    title: {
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
