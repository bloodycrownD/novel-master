/**
 * 服务商列表：每家一行，行尾是 API Key 状态与「更多」；长按行进入多选（顶栏换成「已选 N 项」+ 删除）。
 */
import React, {useCallback, useEffect, useState} from 'react';
import {Alert, RefreshControl, StyleSheet, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {type ProviderListItem} from '@novel-master/core/provider';
import {Result, AppError} from '@novel-master/core/errors';
import {Services} from '@/lib/service/services';
import {ApiKeyStatusTag} from '@/components/provider/ApiKeyStatusTag';
import {useBatchDeleteConfirm} from '@/hooks/useBatchDeleteConfirm';
import {useFocusListReload} from '@/hooks/useFocusListReload';
import {useBatchSelection} from '@/lib/hooks/vfs/use-batch-selection';
import {useBatchBackExit} from '@/lib/hooks/common/useBatchBackExit';
import {useDismissOverlaysOnBlur} from '@/lib/hooks/common/useDismissOverlaysOnBlur';
import {useStackOverrideSetter} from '@/navigation/HeaderContext';
import type {RootStackParamList} from '@/navigation/types';
import {useTheme} from '@/theme/ThemeProvider';
import {useToast} from '@/shell/providers/ToastHost';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/i18n/core';
import {IconButton} from '@/ui/button/IconButton';
import {BatchHeaderActions} from '@/ui/batch/BatchHeaderActions';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {ListCard} from '@/ui/list-card/ListCard';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {BottomSheetMenu} from '@/ui/sheet/BottomSheetMenu';

type Nav = NativeStackNavigationProp<RootStackParamList>;

interface ProviderRow extends ProviderListItem {
    savedCount: number;
}

const EMPTY_ROWS: ProviderRow[] = [];

export function ProvidersScreen() {
    const {tokens} = useTheme();
    const {showToast} = useToast();
    const navigation = useNavigation<Nav>();
    const [menuProviderId, setMenuProviderId] = useState<string | undefined>();
    const batch = useBatchSelection();

    const dismissAllOverlays = useCallback(() => {
        setMenuProviderId(undefined);
    }, []);

    useDismissOverlaysOnBlur(dismissAllOverlays);
    useBatchBackExit(batch.active, batch.exit);

    // 顶栏与页面同底色，「新建」放在顶栏右侧、与标题同一行；多选态标题换成「已选 N 项」、返回键退出多选、
    // 动作位是删除（与会话列表等三处列表的多选表头同一套，不在顶栏下另起一行）。
    const setStackOverride = useStackOverrideSetter();
    useEffect(() => {
        setStackOverride({
            blendWithPage: true,
            title: batch.active ? coreT({key: 'ui.common.selected_count', params: {count: String(batch.selectedCount)}}) : undefined,
            onBack: batch.active ? batch.exit : undefined,
            action: batch.active ? (
                <BatchHeaderActions selectedCount={batch.selectedCount} onDelete={() => confirmBatchDelete(Array.from(batch.selectedIds))} testID="providers-batch-actions" />
            ) : (
                <IconButton line="plus-square" tone="primary" onPress={() => navigation.navigate('ProviderCreate')} accessibilityLabel={coreT({key: "ui.nav.provider_create"})} testID="providers-add" />
            ),
        });
        return () => setStackOverride(undefined);
    }, [setStackOverride, batch.active, batch.selectedCount, batch.exit, navigation]);

    // rows/loading/reload + 聚焦重载走共用 hook；fetcher 抛错进 error 态（配重试）。
    const {rows, loading, error, reload} = useFocusListReload({
        fetcher: useCallback(async () => {
            const listed = await Services.get().providers.providers.list();
            // nm-throw: keep — fetcher 槽位契约：抛错由 useFocusListReload 收进 error 态（配重试）
            if (!listed.ok) throw listed.error;
            const enriched: ProviderRow[] = [];
            for (const provider of listed.value) {
                const saved = await Services.get().providers.providerModels.savedList(provider.id);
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
            const currentModel = await Services.get().providers.state.getCurrentModelId();
            if (!currentModel.ok) return Result.err(currentModel.error);
            const currentModelId = currentModel.value;
            let clearCurrentModel = false;
            if (currentModelId) {
                const saved = await Services.get().providers.providerModels.getSavedById(currentModelId);
                if (!saved.ok) return Result.err(saved.error);
                clearCurrentModel = saved.value?.providerId === providerId;
            }
            const deleted = await Services.get().providers.providers.delete(providerId);
            if (!deleted.ok) return deleted;
            const currentProvider = await Services.get().providers.state.getCurrentProviderId();
            if (!currentProvider.ok) return Result.err(currentProvider.error);
            if (currentProvider.value === providerId) {
                await Services.get().providers.state.resetCurrentProviderId();
            }
            if (clearCurrentModel) {
                await Services.get().providers.state.resetCurrentModelId();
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

    const handleDelete = (providerId: string) => {
        Alert.alert(coreT({key: "ui.provider.delete_title"}), coreT({key: "ui.provider.delete_confirm_msg"}), [
            {text: coreT({key: "ui.common.cancel"}), style: 'cancel'},
            {
                text: coreT({key: "ui.common.delete"}),
                style: 'destructive',
                onPress: () => {
                    (async () => {
                        const deleted = await deleteProviderOne(providerId);
                        if (!deleted.ok) {
                            showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), deleted.error), {kind: 'error'});
                            return;
                        }
                        await reload();
                    })().catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), err), {kind: 'error'}));
                },
            },
        ]);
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
                                <IconButton line="dots" onPress={() => setMenuProviderId(item.id)} accessibilityLabel={coreT({key: "ui.common.more"})} testID={`provider-menu-${item.id}`} />
                            )
                        }
                        badges={<ApiKeyStatusTag status={item.apiKeyStatus} />}
                    />
                ))}
            </View>
        );
    }

    return (
        <SettingsPage
            testID="providers"
            refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} tintColor={tokens.primary} />}
        >
            {body}
            <BottomSheetMenu
                visible={menuProviderId != null}
                items={[{label: coreT({key: "ui.common.delete"}), action: 'delete', danger: true, line: 'trash'}]}
                onClose={() => setMenuProviderId(undefined)}
                onSelect={action => {
                    const id = menuProviderId;
                    setMenuProviderId(undefined);
                    if (!id) {
                        return;
                    }
                    if (action === 'delete') {
                        handleDelete(id);
                    }
                }}
            />
        </SettingsPage>
    );
}

const styles = StyleSheet.create({
    // 卡片之间的间距由 ListCard 自带（底部 8）；这里只给列表与顶栏、两侧的留白。
    list: {paddingTop: 8},
});
