/**
 * 服务商详情：两个页签——「服务商配置」（每行确定即保存）与「模型管理」（已保存模型列表 + 拉取 / 添加 / 批量删除）。
 */
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {RefreshControl, StyleSheet, View} from 'react-native';
import {useNavigation, useRoute} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {RouteProp} from '@react-navigation/native';
import {SavedModelDisplayName, SavedModelSettings, type EditProviderPatch, type LlmProvider} from '@novel-master/core/provider';
import {Result} from '@novel-master/core/errors';
import {ProviderConfigForm, type ProviderConfigPatch} from '@/lib/components/provider/ProviderConfigForm';
import {useBatchDeleteConfirm} from '@/lib/hooks/common/useBatchDeleteConfirm';
import {useBatchSelection} from '@/lib/hooks/vfs/use-batch-selection';
import {useDismissOverlaysOnBlur} from '@/lib/hooks/common/useDismissOverlaysOnBlur';
import {useFocusListReload} from '@/lib/hooks/common/useFocusListReload';
import {Services} from '@/lib/service/services';
import {AppConfirm} from '@/lib/app-confirm';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {useTheme} from '@/ui/theme/ThemeContext';
import {useToast} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/i18n/core';
import {ModelKey} from '@/lib/common/model-key';
import {IconButton} from '@/ui/button/IconButton';
import {BatchMode, useBatchModeBottomInset} from '@/lib/components/batch/BatchMode';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {ListCard} from '@/ui/list-card/ListCard';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {Badge} from '@/ui/badge/Badge';
import {PreferenceSwitch} from '@/ui/preference-row/PreferenceSwitch';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {PopoverMenu} from '@/ui/popover-menu/PopoverMenu';
import {Tabs} from '@/ui/tabs/Tabs';
import {FormInputDialog} from '@/ui/dialog/FormInputDialog';
import {TextPromptModal} from '@/ui/dialog/TextPromptModal';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type DetailRoute = RouteProp<RootStackParamList, 'ProviderDetail'>;

interface ModelRow {
    savedModelId: string;
    vendorModelId: string;
    modelName: string;
    subtitle: string;
    enabled: boolean;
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

    // 默认「服务商配置」（create 后直接可编辑），与「模型管理」页签并列。
    const [activeTab, setActiveTab] = useState<'config' | 'models'>('config');
    const [providerName, setProviderName] = useState<string | undefined>();

    const [addVisible, setAddVisible] = useState(false);
    const [addMenuVisible, setAddMenuVisible] = useState(false);
    const [menuSavedModelId, setMenuSavedModelId] = useState<string | undefined>();
    const [renameModelName, setRenameModelName] = useState('');
    const [renameVisible, setRenameVisible] = useState(false);
    const batch = useBatchSelection();
    // 多选只在「模型管理」页签存在；BatchMode 按 hooks 规则必须每次渲染无条件调用，
    // 不在模型页签时把 selection 换成一个永不激活的替代。
    const idleBatch = useRef(useBatchSelection()).current;

    const dismissAllOverlays = useCallback(() => {
        setAddVisible(false);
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
                    enabled: model.enabled,
                };
            });
        }, [providerId]),
        fallbackValue: EMPTY_ROWS,
    });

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
        // nm-throw: keep — UI 回调解包边界：失败位转 throw 交 FormInputDialog onSubmit 回调链收口（React 回调，调用方改不动）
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
        const picked = await AppConfirm.confirm({title: coreT({key: "ui.provider.delete_model_title"}), message: coreT({key: "ui.common.delete_named_confirm", params: {name: SavedModelDisplayName.format(providerName ?? '', row.modelName)}}), cancel: {label: coreT({key: "ui.common.cancel"})}, confirm: {label: coreT({key: "ui.common.delete"}), danger: true}});
        if (picked !== 'confirm') {
            return;
        }
        (async () => {
            const deleted = await Services.get().providers.providerModels.deleteSaved(row.savedModelId);
            // nm-throw: keep — UI 回调解包边界：失败位转 throw 交调用点 .catch toast（React 回调，调用方改不动）
            if (!deleted.ok) throw deleted.error;
            await reload();
        })().catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), err), {kind: 'error'}));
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
    // 顶栏与多选态整套交给 BatchMode：标题恒为服务商名；「新建」在模型页签的动作位，点开是
    // 浮窗菜单（远程拉取 / 自定义），服务商配置页签没有动作位。多选态（只在模型页签）顶栏换
    // 「已选 N 项」+ 全选、返回键退出，操作收进底部的删除胶囊。
    const addMenu = (
        <PopoverMenu
            visible={addMenuVisible}
            onClose={() => setAddMenuVisible(false)}
            items={[
                {label: coreT({key: "ui.provider.add_model_remote"}), line: 'download', onPress: () => openFromAddMenu(() => { if (providerId) navigation.navigate('ProviderFetchModels', {providerId}); }), testID: 'provider-models-fetch'},
                {label: coreT({key: "ui.provider.add_model_custom"}), line: 'edit', onPress: () => openFromAddMenu(() => setAddVisible(true)), testID: 'provider-models-add'},
            ]}
            testID="provider-models-add-menu"
        >
            <IconButton line="plus-square" tone="primary" onPress={() => setAddMenuVisible(true)} accessibilityLabel={coreT({key: "ui.provider.add_model_title"})} testID="provider-models-add-entry" />
        </PopoverMenu>
    );
    // 页签是一张悬浮卡片，钉在顶栏下方：下面的表单 / 列表滚动时从它底下穿过（同对话 / 我的主页签）。
    // 多选只在模型页签存在，页签行在多选态禁用（退出多选走顶栏返回键 / 底部胶囊动作完成后的 batch.exit）。
    const tabRow = (
        <View testID="provider-detail-tabs">
            <Tabs options={tabOptions} value={activeTab} disabled={batch.active} onChange={value => { setActiveTab(value); batch.exit(); }} variant="card" testIDPrefix="provider-detail-tab" />
        </View>
    );
    const batchMode = (
        <BatchMode
            selection={modelsTabActive ? batch : idleBatch}
            header={{title: providerName, action: modelsTabActive ? addMenu : undefined}}
            allIds={rows.map(row => row.savedModelId)}
            actions={[{key: 'delete', label: coreT({key: 'ui.common.delete'}), line: 'trash', danger: true, onPress: () => confirmBatchDelete(Array.from(batch.selectedIds))}]}
            testIDPrefix="provider-detail-batch"
            top="stack-header"
        />
    );
    const batchInset = useBatchModeBottomInset(modelsTabActive && batch.active);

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
                    // 「已关闭」徽标放 badgesOnSubtitle（行尾已有开关 + ⋮ 菜单，标题行让位）；
                    // 不用 body 槽——ListCard 的 body 与默认布局互斥，会吞掉徽标和行尾槽。
                    const closedBadge = item.enabled ? undefined : <Badge tone="warning" variant="soft">{coreT({key: "ui.provider.disabled_tag"})}</Badge>;
                    return (
                        <ListCard
                            key={item.savedModelId}
                            testID={`provider-model-row-${item.savedModelId}`}
                            accessibilityLabel={label}
                            line="cpu"
                            tintByName={label}
                            title={label}
                            subtitle={item.subtitle || undefined}
                            badges={closedBadge}
                            badgesOnSubtitle={closedBadge != null}
                            selected={batch.active && batch.isSelected(item.savedModelId)}
                            onPress={() => (batch.active ? batch.toggle(item.savedModelId) : navigation.navigate('ModelSampling', {savedModelId: item.savedModelId}))}
                            onLongPress={() => batch.longPress(item.savedModelId)}
                            trailing={
                                batch.active ? (
                                    <BatchCheckbox checked={batch.isSelected(item.savedModelId)} onToggle={() => batch.toggle(item.savedModelId)} accessibilityLabel={label} testID={`provider-model-row-${item.savedModelId}-check`} />
                                ) : (
                                    // 槽自带 gap：开关与 ⋮ 菜单并排；多选态开关随菜单一起让位给 checkbox。
                                    <>
                                        {/* 启用 / 关闭开关（管理路径）：拨动调 setEnabled，成功后整表重载带出新状态；
                                            关闭的模型留在列表里（savedList 不过滤），可重新打开。 */}
                                        <PreferenceSwitch value={item.enabled} onChange={next => {
                                            (async () => {
                                                const updated = await Services.get().providers.providerModels.setEnabled(item.savedModelId, next);
                                                // nm-throw: keep — UI 回调解包边界：失败位转 throw 交调用点 .catch toast（React 回调，调用方改不动）
                                                if (!updated.ok) throw updated.error;
                                                await reload();
                                            })().catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.set_failed"}), err), {kind: 'error'}));
                                        }} accessibilityLabel={label} testID={`provider-model-row-${item.savedModelId}-switch`} />
                                        <PopoverMenu
                                            visible={menuSavedModelId === item.savedModelId}
                                            onClose={() => setMenuSavedModelId(undefined)}
                                            testID={`provider-model-menu-content-${item.savedModelId}`}
                                            items={[
                                                {
                                                    label: coreT({key: "ui.common.rename"}),
                                                    line: 'edit',
                                                    // 改名弹窗的目标行还由 menuSavedModelId 持有（弹窗收起时清），这里只回填初始名并开弹窗。
                                                    onPress: () => {
                                                        setRenameModelName(item.modelName);
                                                        setRenameVisible(true);
                                                    },
                                                },
                                                {label: coreT({key: "ui.common.delete"}), line: 'trash', danger: true, onPress: () => void handleDelete(item)},
                                            ]}
                                        >
                                            <IconButton line="dots" onPress={() => setMenuSavedModelId(item.savedModelId)} accessibilityLabel={coreT({key: "ui.common.more"})} testID={`provider-model-menu-${item.savedModelId}`} />
                                        </PopoverMenu>
                                    </>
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
        <>
        <SettingsPage
            testID="provider-detail"
            bottomInset={batchInset}
            refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} tintColor={tokens.primary} />}
            topOverlay={tabRow}
        >
            {modelsTabActive ? modelsBody : configBody}
            {modelsTabActive ? (
                <>
                    <FormInputDialog
                        visible={addVisible}
                        title={coreT({key: "ui.provider.add_model_title"})}
                        confirmLabel={coreT({key: "ui.common.add"})}
                        fields={[
                            {label: coreT({key: "ui.provider.vendor_model_id_label"}), placeholder: coreT({key: "ui.provider.vendor_model_id_placeholder"}), autoCapitalize: 'none', autoCorrect: false, monospace: true},
                            {label: coreT({key: "ui.common.model_name"}), placeholder: coreT({key: "ui.provider.model_name_keep_hint"}), optional: true},
                        ]}
                        testID="provider-add-model"
                        onCancel={() => setAddVisible(false)}
                        onSubmit={values => {
                            // 成功才关弹窗（保存失败保持打开，沿用旧 TextPromptModal 的确认协议；失败已由 handleAdd throw，这里静默收尾）。
                            void handleAdd(values[0], values[1] || undefined).then(() => setAddVisible(false)).catch(() => undefined);
                        }}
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
                </>
            ) : null}
        </SettingsPage>
        {batchMode}
        </>
    );
}

/**
 * 服务商配置页签：每行确定即提交自己的字段；成功后更新本地记录，不整页重载。
 * 「请求头」「自定义参数」跳独立的键值列表页（ProviderHeaders / ProviderBodyParams）。
 */
// nm-style: keep-local — React 组件：唯一的引用点是 ProviderDetailScreen 的 JSX，内联进去就是嵌套组件定义（每帧新类型、整块重挂载）
function ProviderConfigTab({providerId, onEdited}: {providerId: string; onEdited: (provider: LlmProvider) => void}) {
    const {showToast} = useToast();
    const navigation = useNavigation<Nav>();
    const [provider, setProvider] = useState<LlmProvider | undefined>();
    const [apiKeyStatus, setApiKeyStatus] = useState<'set' | 'not set'>('not set');
    /** 本次输入过的密钥（只用于行上首尾打码；已存密钥不回显）。 */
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

    const commit = useCallback(
        async (patch: ProviderConfigPatch): Promise<Result<void, Error>> => {
            // 行内校验已经拦过空值，这里只做 trim；undefined 的字段不进 patch（保留原值）。
            const input: EditProviderPatch = {
                ...(patch.displayName !== undefined ? {displayName: patch.displayName.trim()} : {}),
                ...(patch.baseUrl !== undefined ? {baseUrl: patch.baseUrl.trim()} : {}),
                ...(patch.apiKey !== undefined ? {apiKey: patch.apiKey.trim()} : {}),
                ...(patch.protocol !== undefined ? {protocol: patch.protocol} : {}),
            };
            const edited = await Services.get().providers.providers.edit(providerId, input);
            if (!edited.ok) {
                return Result.err(edited.error);
            }
            setProvider(edited.value);
            onEdited(edited.value);
            if (patch.apiKey !== undefined) {
                setApiKeyInput(patch.apiKey.trim());
                setApiKeyStatus('set');
            }
            return Result.ok(undefined);
        },
        [providerId, onEdited],
    );

    // 记录还没读到：加载中转圈，读取失败给重试。
    if (provider === undefined) {
        return loading ? <ListStateView kind="loading" testID="provider-config-state" /> : <ListStateView kind="error" message={coreT({key: "ui.common.load_failed"})} actionLabel={coreT({key: "ui.common.retry"})} onAction={() => void load()} testID="provider-config-state" />;
    }

    return (
        <ProviderConfigForm
            mode="commit"
            provider={provider}
            apiKeyStatus={apiKeyStatus}
            apiKeyInput={apiKeyInput}
            commit={commit}
            isBuiltin={provider.isBuiltin}
            onOpenHeaders={() => navigation.navigate('ProviderHeaders', {providerId})}
            onOpenBodyParams={() => navigation.navigate('ProviderBodyParams', {providerId})}
        />
    );
}

const styles = StyleSheet.create({
});
