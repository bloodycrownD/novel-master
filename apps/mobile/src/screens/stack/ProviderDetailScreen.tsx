/**
 * 服务商详情：两个页签——「服务商配置」（每行确定即保存）与「模型管理」（已保存模型列表 + 拉取 / 添加 / 批量删除）。
 */
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Alert, RefreshControl, StyleSheet, View} from 'react-native';
import {useFocusEffect, useNavigation, useRoute} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {RouteProp} from '@react-navigation/native';
import {SavedModelDisplayName, SavedModelSettings, type EditProviderPatch, type LlmProvider} from '@novel-master/core/provider';
import {Result} from '@novel-master/core/errors';
import {FetchModelsSheet} from '@/components/provider/FetchModelsSheet';
import {ProviderForm, ProviderFormMapper, type ProviderFormField, type ProviderFormValues} from '@/components/provider/ProviderForm';
import {useBatchDeleteConfirm} from '@/hooks/useBatchDeleteConfirm';
import {useBatchSelection} from '@/lib/hooks/vfs/use-batch-selection';
import {useBatchBackExit} from '@/lib/hooks/common/useBatchBackExit';
import {useDismissOverlaysOnBlur} from '@/lib/hooks/common/useDismissOverlaysOnBlur';
import {useFocusListReload} from '@/hooks/useFocusListReload';
import {Services} from '@/lib/service/services';
import {useStackOverrideSetter} from '@/navigation/HeaderContext';
import type {RootStackParamList} from '@/navigation/types';
import {useTheme} from '@/theme/ThemeProvider';
import {useToast} from '@/shell/providers/ToastHost';
import {ToastMessage} from '@/lib/errors/toast-message';
import {FormatError} from '@/lib/errors/format-error';
import {coreT} from '@/i18n/core';
import {ModelKey} from '@/utils/model-key';
import {IconButton} from '@/ui/button/IconButton';
import {BatchHeaderActions} from '@/ui/batch/BatchHeaderActions';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {ListCard} from '@/ui/list-card/ListCard';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {PopoverMenu} from '@/ui/popover-menu/PopoverMenu';
import {Tabs} from '@/ui/tabs/Tabs';
import {BottomSheetMenu} from '@/ui/sheet/BottomSheetMenu';
import {TextPromptModal} from '@/components/ui/TextPromptModal';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type DetailRoute = RouteProp<RootStackParamList, 'ProviderDetail'>;

interface ModelRow {
    savedModelId: string;
    vendorModelId: string;
    modelName: string;
    subtitle: string;
}

const EMPTY_ROWS: ModelRow[] = [];

export function ProviderDetailScreen() {
    const {tokens} = useTheme();
    const {showToast} = useToast();
    const navigation = useNavigation<Nav>();
    const route = useRoute<DetailRoute>();
    // 页签译文在渲染期求值（ui-copy/i18n-1：不在模块 import 期冻结）。
    const tabOptions = useMemo<Array<{value: 'config' | 'models'; label: string}>>(() => [{value: 'config', label: coreT({key: "ui.nav.providers"})}, {value: 'models', label: coreT({key: "ui.nav.model_management"})}], []);
    const providerId = route.params?.providerId;
    // 屏级 override：自动带 ownerRouteKey，转场期间不泄漏到相邻屏 header。
    const setStackOverride = useStackOverrideSetter();

    // 默认「服务商配置」（create 后直接可编辑），与「模型管理」页签并列。
    const [activeTab, setActiveTab] = useState<'config' | 'models'>('config');
    const [providerName, setProviderName] = useState<string | undefined>();

    const [addVisible, setAddVisible] = useState(false);
    const [addMenuVisible, setAddMenuVisible] = useState(false);
    const [fetchVisible, setFetchVisible] = useState(false);
    const [menuSavedModelId, setMenuSavedModelId] = useState<string | undefined>();
    const [renameModelName, setRenameModelName] = useState('');
    const [renameVisible, setRenameVisible] = useState(false);
    const batch = useBatchSelection();
    useBatchBackExit(batch.active, batch.exit);

    const dismissAllOverlays = useCallback(() => {
        setAddVisible(false);
        setFetchVisible(false);
        setMenuSavedModelId(undefined);
        setRenameVisible(false);
    }, []);

    useDismissOverlaysOnBlur(dismissAllOverlays);

    // rows/loading/reload + 聚焦重载走共用 hook；加载失败渲染错误态 + 重试。
    const {rows, loading, error, reload} = useFocusListReload<ModelRow[]>({
        fetcher: useCallback(async () => {
            if (!providerId) {
                // 缺路由参数：空态兜底（fetcher 返回 null 由 hook 落到 fallbackValue）
                return null;
            }
            const got = await Services.get().providers.providers.get(providerId);
            // nm-throw: keep — fetcher 槽位契约：抛错由 useFocusListReload 收进 error 态（配重试）
            if (!got.ok) throw got.error;
            const provider = got.value;
            setProviderName(provider.displayName);
            const saved = await Services.get().providers.providerModels.savedList(providerId);
            // nm-throw: keep — fetcher 槽位契约：同上，收进 hook error 态
            if (!saved.ok) throw saved.error;
            const nameCounts = new Map<string, number>();
            for (const model of saved.value) {
                const key = ModelKey.name(model.providerId, model.modelName);
                nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
            }
            return saved.value.map(model => {
                const sampling = SavedModelSettings.sampling(model.settings);
                const hasSampling = Boolean(sampling.enabled && sampling.params);
                const duplicate = (nameCounts.get(ModelKey.name(model.providerId, model.modelName)) ?? 0) > 1;
                return {
                    savedModelId: model.id,
                    vendorModelId: model.vendorModelId,
                    modelName: model.modelName,
                    subtitle: [duplicate ? model.vendorModelId : undefined, hasSampling ? coreT({key: "ui.provider.sampling_badge"}) : undefined].filter(Boolean).join(' · '),
                };
            });
        }, [providerId, setStackOverride]),
        fallbackValue: EMPTY_ROWS,
    });

    // 失焦时清掉栈顶标题覆盖（重载本身已交给 useFocusListReload）。
    const onScreenBlur = useCallback(() => {
        return () => setStackOverride(undefined);
    }, [setStackOverride]);
    useFocusEffect(onScreenBlur);

    useEffect(() => {
        if (!providerId) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.error"}), coreT({key: "ui.provider.provider_id_missing"})), {kind: 'error'});
            navigation.goBack();
        }
    }, [providerId, navigation, showToast]);

    const handleAdd = async (vendorModelId: string, modelName?: string) => {
        if (!providerId) {
            return;
        }
        const savedModel = await Services.get().providers.providerModels.save(providerId, vendorModelId, modelName);
        // nm-throw: keep — UI 回调解包边界：失败位转 throw 交 TextPromptModal onConfirm 回调链收口（React 回调，调用方改不动）
        if (!savedModel.ok) throw savedModel.error;
        await reload();
        showToast(coreT({key: "ui.provider.models_added_done"}), {kind: 'success'});
    };

    const confirmBatchDelete = useBatchDeleteConfirm<string>({
        title: coreT({key: "ui.provider.delete_model_title"}),
        message: ids => coreT({key: "ui.provider.delete_models_confirm", params: {count: ids.length}}),
        // 五期门⑦：deleteSaved 已知失败沿返回值到达，直接透传，不再走 try/catch 桥。
        deleteOne: useCallback(
            async (savedModelId: string) => {
                return Services.get().providers.providerModels.deleteSaved(savedModelId);
            },
            [],
        ),
        onDone: async () => {
            await reload();
            batch.exit();
        },
    });

    const handleDelete = async (row: ModelRow) => {
        Alert.alert(coreT({key: "ui.provider.delete_model_title"}), coreT({key: "ui.common.delete_named_confirm", params: {name: SavedModelDisplayName.format(providerName ?? '', row.modelName)}}), [
            {text: coreT({key: "ui.common.cancel"}), style: 'cancel'},
            {
                text: coreT({key: "ui.common.delete"}),
                style: 'destructive',
                onPress: () => {
                    (async () => {
                        const deleted = await Services.get().providers.providerModels.deleteSaved(row.savedModelId);
                        // nm-throw: keep — UI 回调解包边界：失败位转 throw 交调用点 .catch toast（React 回调，调用方改不动）
                        if (!deleted.ok) throw deleted.error;
                        await reload();
                    })().catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), err), {kind: 'error'}));
                },
            },
        ]);
    };

    const handleRename = async (modelName: string) => {
        if (!menuSavedModelId) {
            return;
        }
        try {
            const renamed = await Services.get().providers.providerModels.editSaved(menuSavedModelId, modelName);
            // nm-throw: keep — UI 回调解包边界：失败位转 throw 交本地 catch toast（React 回调，调用方改不动）
            if (!renamed.ok) throw renamed.error;
            await reload();
            showToast(coreT({key: "ui.provider.model_renamed_done"}), {kind: 'success'});
            setMenuSavedModelId(undefined);
        } catch (error) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.rename_failed"}), error), {kind: 'error'});
            // nm-throw: keep — 失败不关弹窗：这里 rethrow 是为了阻断 handleConfirm 的 onClose（让弹窗保持打开）；promise 由其调用点的 `.catch(() => undefined)` 静默收尾（TextPromptModal.tsx）。不是平台契约，但换成返回值要改 TextPromptModal 的确认协议
            throw error;
        }
    };

    // 配置页签改名后：栈顶标题与模型行的「服务商/模型」前缀跟着改。
    const handleEdited = useCallback(
        (edited: LlmProvider) => {
            setProviderName(edited.displayName);
        },
        [setProviderName],
    );
    // 浮窗菜单先收起再打开它对应的弹层（两层窗口叠着，返回键要按两次）。
    const openFromAddMenu = useCallback((open: () => void) => {
        setAddMenuVisible(false);
        open();
    }, []);

    const modelsTabActive = activeTab === 'models';
    // 栈顶标题跟着服务商名走；两个页签的顶栏都与页面同底色（表单页签也不例外），「新建」在模型页签的动作位，
    // 点开是浮窗菜单：远程拉取 / 自定义。多选态标题换成「已选 N 项」、返回键退出多选、动作位是删除 + 全选。
    useEffect(() => {
        if (!providerName) {
            return;
        }
        const allSelectedNow = rows.length > 0 && batch.selectedCount === rows.length;
        const batching = modelsTabActive && batch.active;
        let action: React.ReactNode;
        if (batching) {
            action = (
                <BatchHeaderActions
                    selectedCount={batch.selectedCount}
                    onSelectAll={() => batch.selectRange(allSelectedNow ? [] : rows.map(row => row.savedModelId))}
                    allSelected={allSelectedNow}
                    onDelete={() => confirmBatchDelete(Array.from(batch.selectedIds))}
                    testID="provider-detail-batch-actions"
                />
            );
        } else if (!modelsTabActive) {
            action = undefined;
        } else {
            action = (
                <PopoverMenu
                    visible={addMenuVisible}
                    onClose={() => setAddMenuVisible(false)}
                    items={[
                        {label: coreT({key: "ui.provider.add_model_remote"}), line: 'download', onPress: () => openFromAddMenu(() => setFetchVisible(true)), testID: 'provider-models-fetch'},
                        {label: coreT({key: "ui.provider.add_model_custom"}), line: 'edit', onPress: () => openFromAddMenu(() => setAddVisible(true)), testID: 'provider-models-add'},
                    ]}
                    testID="provider-models-add-menu"
                >
                    <IconButton line="plus-square" tone="primary" onPress={() => setAddMenuVisible(true)} accessibilityLabel={coreT({key: "ui.provider.add_model_title"})} testID="provider-models-add-entry" />
                </PopoverMenu>
            );
        }
        setStackOverride({
            title: batching ? coreT({key: 'ui.common.selected_count', params: {count: String(batch.selectedCount)}}) : providerName,
            blendWithPage: true,
            onBack: batching ? batch.exit : undefined,
            action,
        });
    }, [providerName, modelsTabActive, batch.active, batch.selectedCount, batch.exit, batch.selectRange, rows, addMenuVisible, openFromAddMenu, setStackOverride]);

    const menuRow = rows.find(r => r.savedModelId === menuSavedModelId);
    const allSelected = rows.length > 0 && batch.selectedCount === rows.length;

    // 模型列表区：首载转圈 / 失败给重试 / 空态 / 就绪渲染已保存模型列表
    let modelsBody: React.ReactNode;
    if (loading && rows.length === 0) {
        modelsBody = <ListStateView kind="loading" testID="provider-detail-state" />;
    } else if (error) {
        modelsBody = <ListStateView kind="error" message={error} actionLabel={coreT({key: "ui.common.retry"})} onAction={() => void reload()} testID="provider-detail-state" />;
    } else if (rows.length === 0) {
        modelsBody = <ListStateView kind="empty" message={coreT({key: "ui.provider.empty_saved_models"})} testID="provider-detail-state" />;
    } else {
        modelsBody = (
            // 每个已保存模型一张独立卡片（与服务商列表同款）；分组标题由页签「模型管理」承担，不再另写。
            <View testID="provider-models-group">
                {rows.map(item => {
                    const label = SavedModelDisplayName.format(providerName ?? '', item.modelName);
                    return (
                        <ListCard
                            key={item.savedModelId}
                            testID={`provider-model-row-${item.savedModelId}`}
                            accessibilityLabel={label}
                            line="cpu"
                            tintByName={label}
                            title={label}
                            subtitle={item.subtitle || undefined}
                            selected={batch.active && batch.isSelected(item.savedModelId)}
                            onPress={() => (batch.active ? batch.toggle(item.savedModelId) : navigation.navigate('ModelSampling', {savedModelId: item.savedModelId}))}
                            onLongPress={() => batch.longPress(item.savedModelId)}
                            trailing={
                                batch.active ? (
                                    <BatchCheckbox checked={batch.isSelected(item.savedModelId)} onToggle={() => batch.toggle(item.savedModelId)} accessibilityLabel={label} testID={`provider-model-row-${item.savedModelId}-check`} />
                                ) : (
                                    <IconButton line="dots" onPress={() => setMenuSavedModelId(item.savedModelId)} accessibilityLabel={coreT({key: "ui.common.more"})} testID={`provider-model-menu-${item.savedModelId}`} />
                                )
                            }
                        />
                    );
                })}
            </View>
        );
    }

    const configBody = providerId ? <ProviderConfigTab providerId={providerId} onEdited={handleEdited} /> : <ListStateView kind="error" message={coreT({key: "ui.provider.provider_id_missing"})} testID="provider-config-state" />;

    return (
        <SettingsPage
            testID="provider-detail"
            refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} tintColor={tokens.primary} />}
        >
            <View testID="provider-detail-tabs" style={styles.tabRow}>
                <Tabs options={tabOptions} value={activeTab} onChange={value => { setActiveTab(value); batch.exit(); }} variant="card" testIDPrefix="provider-detail-tab" />
            </View>
            {modelsTabActive ? modelsBody : configBody}
            {modelsTabActive ? (
                <>
                    <TextPromptModal
                        visible={addVisible}
                        variant="bottom"
                        title={coreT({key: "ui.provider.add_model_title"})}
                        confirmLabel={coreT({key: "ui.common.add"})}
                        fields={[
                            {label: coreT({key: "ui.provider.vendor_model_id_label"}), placeholder: coreT({key: "ui.provider.vendor_model_id_placeholder"}), autoCapitalize: 'none'},
                            {label: coreT({key: "ui.provider.model_name_optional_label"}), placeholder: coreT({key: "ui.common.model_name"}), optional: true},
                        ]}
                        onClose={() => setAddVisible(false)}
                        onConfirm={values => handleAdd(values[0], values[1] || undefined)}
                    />
                    <TextPromptModal
                        visible={renameVisible}
                        variant="bottom"
                        title={coreT({key: "ui.provider.rename_model_title"})}
                        label={coreT({key: "ui.common.model_name"})}
                        placeholder={coreT({key: "ui.common.model_name"})}
                        initialValue={renameModelName}
                        autoCapitalize="none"
                        confirmLabel={coreT({key: "ui.common.save"})}
                        onClose={() => {
                            setRenameVisible(false);
                            setMenuSavedModelId(undefined);
                        }}
                        onConfirm={values => handleRename(values[0])}
                    />
                    {providerId ? <FetchModelsSheet visible={fetchVisible} providerId={providerId} onClose={() => setFetchVisible(false)} onSaved={() => void reload()} /> : null}
                    <BottomSheetMenu
                        visible={menuSavedModelId != null}
                        items={[
                            {label: coreT({key: "ui.common.rename"}), action: 'rename', line: 'edit'},
                            {label: coreT({key: "ui.common.delete"}), action: 'delete', danger: true, line: 'trash'},
                        ]}
                        onClose={() => setMenuSavedModelId(undefined)}
                        onSelect={action => {
                            const row = menuRow;
                            if (action === 'rename' && row) {
                                setRenameModelName(row.modelName);
                                setRenameVisible(true);
                            } else if (action === 'delete' && row) {
                                setMenuSavedModelId(undefined);
                                handleDelete(row).catch(() => undefined);
                            }
                        }}
                    />
                </>
            ) : null}
        </SettingsPage>
    );
}

/**
 * 服务商配置页签：每行确定即提交自己的字段；成功后更新本地记录，不整页重载。
 */
// nm-style: keep-local — React 组件：唯一的引用点是 ProviderDetailScreen 的 JSX，内联进去就是嵌套组件定义（每帧新类型、整块重挂载）
function ProviderConfigTab({providerId, onEdited}: {providerId: string; onEdited: (provider: LlmProvider) => void}) {
    const {showToast} = useToast();
    const [provider, setProvider] = useState<LlmProvider | undefined>();
    const [apiKeyStatus, setApiKeyStatus] = useState<'set' | 'not set'>('not set');
    /** 本次输入过的密钥（只用于行上显示圆点；已存密钥不回显）。 */
    const [apiKeyInput, setApiKeyInput] = useState('');
    const [loading, setLoading] = useState(true);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const got = await Services.get().providers.providers.get(providerId);
            // nm-throw: keep — UI 回调解包边界：失败位转 throw 交本地 catch 设错误态（React 回调，调用方改不动）
            if (!got.ok) throw got.error;
            const listed = await Services.get().providers.providers.list();
            // nm-throw: keep — UI 回调解包边界：同上，交本地 catch 设错误态
            if (!listed.ok) throw listed.error;
            setProvider(got.value);
            setApiKeyStatus(listed.value.find(p => p.id === providerId)?.apiKeyStatus ?? 'not set');
        } catch (error) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.load_failed"}), error), {kind: 'error'});
        } finally {
            setLoading(false);
        }
    }, [providerId, showToast]);

    useEffect(() => {
        load().catch(() => undefined);
    }, [load]);

    const values: ProviderFormValues | undefined = provider && {displayName: provider.displayName, protocol: provider.protocol, baseUrl: provider.baseUrl, apiKey: apiKeyInput, headersJson: Object.keys(provider.headers).length > 0 ? JSON.stringify(provider.headers) : '', bodyParamsJson: Object.keys(provider.bodyParams ?? {}).length > 0 ? JSON.stringify(provider.bodyParams) : ''};

    const commit = useCallback(
        async (patch: Partial<ProviderFormValues>): Promise<Result<void, Error>> => {
            const {headersJson, bodyParamsJson, ...fields} = patch;
            // 行内校验已经拦过空值与非法 JSON，这里只做 trim 与 JSON 转换；undefined 的字段不进 patch（保留原值）。
            const input: EditProviderPatch = {
                ...fields,
                ...(fields.displayName !== undefined ? {displayName: fields.displayName.trim()} : {}),
                ...(fields.baseUrl !== undefined ? {baseUrl: fields.baseUrl.trim()} : {}),
                ...(fields.apiKey !== undefined ? {apiKey: fields.apiKey.trim()} : {}),
                ...(headersJson !== undefined ? {headers: ProviderFormMapper.parseHeadersJson(headersJson)} : {}),
                ...(bodyParamsJson !== undefined ? {bodyParams: ProviderFormMapper.parseBodyParamsJson(bodyParamsJson)} : {}),
            };
            const edited = await Services.get().providers.providers.edit(providerId, input);
            if (!edited.ok) {
                return Result.err(edited.error);
            }
            setProvider(edited.value);
            onEdited(edited.value);
            if (fields.apiKey !== undefined) {
                setApiKeyInput(fields.apiKey.trim());
                setApiKeyStatus('set');
            }
            return Result.ok(undefined);
        },
        [providerId, onEdited],
    );

    // nm-style: keep-local — 行内校验：headers / bodyParams 的失败文案来自解析函数抛出的 Error，要 catch 后转成返回值
    const validate = (field: ProviderFormField, value: string): string | undefined => {
        if (field === 'displayName' || field === 'baseUrl') {
            return value.trim() ? undefined : coreT({key: "ui.provider.name_baseurl_required"});
        }
        if ((field === 'apiKey' || field === 'headersJson') && !value.trim()) {
            return coreT({key: "ui.provider.change_required"});
        }
        try {
            if (field === 'headersJson') {
                ProviderFormMapper.parseHeadersJson(value);
            } else if (field === 'bodyParamsJson') {
                ProviderFormMapper.parseBodyParamsJson(value);
            }
            return undefined;
        } catch (error) {
            return FormatError.format(error);
        }
    };

    // 记录还没读到：加载中转圈，读取失败给重试。
    if (values === undefined || provider === undefined) {
        return loading ? <ListStateView kind="loading" testID="provider-config-state" /> : <ListStateView kind="error" message={coreT({key: "ui.common.load_failed"})} actionLabel={coreT({key: "ui.common.retry"})} onAction={() => void load()} testID="provider-config-state" />;
    }

    return <ProviderForm mode="edit" values={values} commit={commit} validate={validate} isBuiltin={provider.isBuiltin} apiKeyStatus={apiKeyStatus} />;
}

const styles = StyleSheet.create({
    tabRow: {paddingBottom: 12},
});
