/**
 * 服务商列表：每家一行，行尾是 API Key 状态与「更多」；长按行进入多选（顶栏换成「已选 N 项」+ 删除）。
 */
import React, {useCallback, useState} from 'react';
import {RefreshControl, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {type ProviderListItem} from '@novel-master/core/service/provider';
import {Result, AppError} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import {ApiKeyStatusTag} from '@/components/provider/ApiKeyStatusTag';
import {useBatchDeleteConfirm} from '@/lib/hooks/common/useBatchDeleteConfirm';
import {useFocusListReload} from '@/lib/hooks/common/useFocusListReload';
import {useBatchSelection} from '@/lib/hooks/vfs/use-batch-selection';
import {useDismissOverlaysOnBlur} from '@/lib/hooks/common/useDismissOverlaysOnBlur';
import {AppConfirm} from '@/lib/app-confirm';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {useTheme} from '@/ui/theme/ThemeContext';
import {useToast, type ToastContextValue} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/lib/utils/i18n/core';
import {IconButton} from '@/ui/button/IconButton';
import {TextInputDialog} from '@/ui/dialog/TextInputDialog';
import {BatchMode, useBatchModeBottomInset} from '@/components/batch/BatchMode';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {ListCard} from '@/ui/list-card/ListCard';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {PopoverMenu} from '@/ui/popover-menu/PopoverMenu';
import {providersStyles as styles} from '@/styles/screens/providers/ProvidersScreen.styles';

type Nav = NativeStackNavigationProp<RootStackParamList>;

interface ProviderRow extends ProviderListItem {
    savedCount: number;
}

const EMPTY_ROWS: ProviderRow[] = [];

/** 确认后删除单个服务商：失败 toast（交 .catch），删成刷新列表。 */
async function deleteProviderConfirmed(providerId: string, deleteProviderOne: (providerId: string) => Promise<Result<void, AppError>>, reload: () => Promise<unknown>, showToast: ToastContextValue['showToast']): Promise<void> {
    const deleted = await deleteProviderOne(providerId);
    if (!deleted.ok) {
        showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), deleted.error), {kind: 'error'});
        return;
    }
    await reload();
}

export function ProvidersScreen() {
    const {tokens} = useTheme();
    const {showToast} = useToast();
    const navigation = useNavigation<Nav>();
    const [menuProviderId, setMenuProviderId] = useState<string | undefined>();
    /** 行菜单「重命名」的目标（弹窗预填当前名称）。 */
    const [renameTarget, setRenameTarget] = useState<{id: string; name: string} | undefined>();
    const batch = useBatchSelection();

    const dismissAllOverlays = useCallback(() => {
        setMenuProviderId(undefined);
        setRenameTarget(undefined);
    }, []);

    useDismissOverlaysOnBlur(dismissAllOverlays);

    // rows/loading/reload + 聚焦重载走共用 hook；fetcher 抛错进 error 态（配重试）。
    const {rows, loading, error, reload} = useFocusListReload({
        fetcher: useCallback(async () => {
            const listed = await Container.get('providers').providers.list();
            // nm-throw: keep — 本项目约定：fetcher 槽位以 throw 报失败；依赖方 = useFocusListReload 的 catch（收进 error 态，配重试）
            if (!listed.ok) throw listed.error;
            const enriched: ProviderRow[] = [];
            for (const provider of listed.value) {
                const saved = await Container.get('providers').providerModels.savedList(provider.id);
                // nm-throw: keep — fetcher 槽位契约：同上，收进 hook error 态
                if (!saved.ok) throw saved.error;
                enriched.push({...provider, savedCount: saved.value.length});
            }
            return enriched;
        }, []),
        fallbackValue: EMPTY_ROWS,
    });

    // 删除单个服务商：级联清掉「当前服务商/模型」的指向，避免悬空引用。
    // ⚠️ currentModelId 的归属判定必须在 providers.delete 之前完成——delete 会级联抹掉
    // 该服务商名下的全部已保存模型行，之后再 getSavedById 恒为 null，reset 永不执行，
    // currentModelId 就会悬空固化进新会话的 agent_config_json，发消息时才抛
    // INVALID_SAVED_MODEL_ID 且 UI 零解释。这是 core `DefaultProviderService.delete`
    // 把 currentModelId 当软指针（不参与 SAVED_MODEL_IN_USE 前置拒绝）的另一半契约，
    // cli / desktop / mobile 三调用方必须一致，改任一方须同步复核另外两方。
    const deleteProviderOne = useCallback(
        async (providerId: string): Promise<Result<void, AppError>> => {
            const currentModel = await Container.get('providers').state.getCurrentModelId();
            if (!currentModel.ok) return Result.err(currentModel.error);
            const currentModelId = currentModel.value;
            let clearCurrentModel = false;
            if (currentModelId) {
                const saved = await Container.get('providers').providerModels.getSavedById(currentModelId);
                if (!saved.ok) return Result.err(saved.error);
                clearCurrentModel = saved.value?.providerId === providerId;
            }
            const deleted = await Container.get('providers').providers.delete(providerId);
            if (!deleted.ok) return deleted;
            const currentProvider = await Container.get('providers').state.getCurrentProviderId();
            if (!currentProvider.ok) return Result.err(currentProvider.error);
            if (currentProvider.value === providerId) {
                const resetProvider = await Container.get('providers').state.resetCurrentProviderId();
                if (!resetProvider.ok) {
                    return Result.err(resetProvider.error);
                }
            }
            if (clearCurrentModel) {
                const resetModel = await Container.get('providers').state.resetCurrentModelId();
                if (!resetModel.ok) {
                    return Result.err(resetModel.error);
                }
            }
            return Result.ok(undefined);
        },
        [],
    );

    const confirmBatchDelete = useBatchDeleteConfirm<string>({
        title: coreT({key: "ui.provider.delete_title"}),
        message: ids => coreT({key: "ui.provider.delete_batch_confirm", params: {count: ids.length}}),
        deleteOne: deleteProviderOne,
        onDone: async () => {
            await reload();
            batch.exit();
        },
    });

    // 顶栏与多选态整套（普通态：灰底 + 「新建」；多选态：顶栏「已选 N 项」+ 全选，操作在底部胶囊）。
    const batchMode = (
        <BatchMode
            selection={batch}
            header={{action: <IconButton line="plus-square" tone="primary" onPress={() => navigation.navigate('ProviderCreate')} accessibilityLabel={coreT({key: "ui.nav.provider_create"})} testID="providers-add" />}}
            allIds={rows.map(row => row.id)}
            actions={[{key: 'delete', label: coreT({key: 'ui.common.delete'}), line: 'trash', danger: true, onPress: () => confirmBatchDelete(Array.from(batch.selectedIds))}]}
            testIDPrefix="providers-batch"
            top="stack-header"
        />
    );
    const batchInset = useBatchModeBottomInset(batch.active);

    const handleDelete = (providerId: string) => {
        void AppConfirm.confirm({title: coreT({key: "ui.provider.delete_title"}), message: coreT({key: "ui.provider.delete_confirm_msg"}), cancel: {label: coreT({key: "ui.common.cancel"})}, confirm: {label: coreT({key: "ui.common.delete"}), danger: true}}).then(picked => {
            if (picked !== 'confirm') {
                return;
            }
            deleteProviderConfirmed(providerId, deleteProviderOne, reload, showToast).catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), err), {kind: 'error'}));
        });
    };

    // 首载转圈 / 失败给重试 / 空态 / 就绪渲染列表
    let body: React.ReactNode;
    if (loading && rows.length === 0) {
        body = <ListStateView kind="loading" testID="providers-state" />;
    } else if (error) {
        body = <ListStateView kind="error" message={error} actionLabel={coreT({key: "ui.common.retry"})} onAction={() => void reload()} testID="providers-state" />;
    } else if (rows.length === 0) {
        body = <ListStateView kind="empty" message={coreT({key: "ui.provider.empty_hint"})} testID="providers-state" />;
    } else {
        body = (
            // 每家服务商一张独立卡片（与会话 / 项目工作区的列表同款），不并成一张大卡。
            <View style={styles.list} testID="providers-group">
                {rows.map(item => (
                    <ListCard
                        key={item.id}
                        testID={`provider-row-${item.id}`}
                        accessibilityLabel={item.displayName}
                        line="plug"
                        tintByName={item.displayName}
                        title={item.displayName}
                        subtitle={coreT({key: "ui.provider.models_saved_meta", params: {count: item.savedCount}})}
                        selected={batch.active && batch.isSelected(item.id)}
                        onPress={() => (batch.active ? batch.toggle(item.id) : navigation.navigate('ProviderDetail', {providerId: item.id}))}
                        onLongPress={() => batch.longPress(item.id)}
                        trailing={
                            batch.active ? (
                                <BatchCheckbox checked={batch.isSelected(item.id)} onToggle={() => batch.toggle(item.id)} accessibilityLabel={item.displayName} testID={`provider-row-${item.id}-check`} />
                            ) : (
                                <PopoverMenu
                                    visible={menuProviderId === item.id}
                                    onClose={() => setMenuProviderId(undefined)}
                                    testID={`provider-menu-content-${item.id}`}
                                    items={[
                                        {label: coreT({key: "ui.common.rename"}), line: 'edit', onPress: () => setRenameTarget({id: item.id, name: item.displayName})},
                                        {label: coreT({key: "ui.common.delete"}), line: 'trash', danger: true, onPress: () => handleDelete(item.id)},
                                    ]}
                                >
                                    <IconButton line="dots" onPress={() => setMenuProviderId(item.id)} accessibilityLabel={coreT({key: "ui.common.more"})} testID={`provider-menu-${item.id}`} />
                                </PopoverMenu>
                            )
                        }
                        badges={<ApiKeyStatusTag status={item.apiKeyStatus} />}
                    />
                ))}
            </View>
        );
    }

    return (
        <>
        <SettingsPage
            testID="providers"
            bottomInset={batchInset}
            refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} tintColor={tokens.primary} />}
        >
            {body}
        </SettingsPage>
        <TextInputDialog
            visible={renameTarget != null}
            title={coreT({key: "ui.provider.rename_title"})}
            label={coreT({key: "ui.provider.name_label"})}
            autoCapitalize="none"
            autoCorrect={false}
            initialValue={renameTarget?.name ?? ''}
            validate={value => (value.trim() ? undefined : coreT({key: "ui.provider.name_required"}))}
            testID="provider-rename-dialog"
            onCancel={() => setRenameTarget(undefined)}
            onSubmit={name => {
                const target = renameTarget;
                setRenameTarget(undefined);
                if (!target) {
                    return;
                }
                // 保存成功弹「已保存」并重载列表；失败转 toast，弹窗已收起不再阻断。
                void Container.get('providers').providers.edit(target.id, {displayName: name.trim()}).then(async renamed => {
                    if (!renamed.ok) {
                        showToast(ToastMessage.toast(coreT({key: "ui.common.rename_failed"}), renamed.error), {kind: 'error'});
                        return;
                    }
                    showToast(coreT({key: "ui.common.field_saved", params: {name: coreT({key: "ui.provider.rename_title"})}}), {kind: 'success'});
                    await reload();
                });
            }}
        />
        {batchMode}
        </>
    );
}
