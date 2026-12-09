/**
 * 单模型设置：模型 / 内部预算（上下文、计数）/ 生成参数（思考、采样）三张卡，组名是卡内第一行、
 * 右侧带状态小字（风格稿 sampling-config：每组一张卡、说明收进卡底、没有卡外小字）。
 * 每行确定即保存，没有保存按钮。顶栏带「删除」：单个模型在这里删（模型管理页的行尾只留启用开关），
 * 改名走「模型名称」行。
 */
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {useFocusEffect, useNavigation, useRoute} from '@react-navigation/native';
import type {RouteProp} from '@react-navigation/native';
import {SavedModelSettings, THINKING_LEVEL_SELECT_OPTIONS, TOKEN_COUNTER_MODE_SELECT_OPTIONS, type ModelSamplingParams, type SavedModel, type SavedModelSettingsPatch} from '@novel-master/core/model/provider';
import {type LlmProtocolKind} from '@novel-master/core/driver/llm-protocol';
import {type TokenizerOverride} from '@novel-master/core/model/tokenizer';
import {Result} from '@novel-master/core/common';
import {SamplingForm} from '@/components/provider/SamplingForm';
import {Services} from '@/lib/service/registry';
import {AppConfirm} from '@/lib/app-confirm';
import {useStackOverrideSetter} from '@/components/context/HeaderContext';
import {IconButton} from '@/ui/button/IconButton';
import type {LineIconName} from '@/ui/icons/line-icons';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {useToast} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/lib/utils/i18n/core';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceGroupHeader} from '@/ui/preference-row/PreferenceGroupHeader';
import {PreferencePickerRow, type PreferencePickerItem} from '@/ui/preference-row/PreferencePickerRow';
import {PreferenceRow} from '@/ui/preference-row/PreferenceRow';
import {PreferenceSegmentRow} from '@/ui/preference-row/PreferenceSegmentRow';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';

type SamplingRoute = RouteProp<RootStackParamList, 'ModelSampling'>;

/** 计数方式选项在选择弹窗里的图标：自动 / tiktoken 取通用线性图标，Claude / Gemma 用各自的厂商标志。 */
const COUNTER_MODE_ICONS: Partial<Record<TokenizerOverride, LineIconName>> = {auto: 'sparkles', tiktoken: 'code', claude: 'claude', gemma: 'gemma'};

export function ModelSamplingScreen() {
    const {showToast} = useToast();
    const navigation = useNavigation();
    const route = useRoute<SamplingRoute>();
    const savedModelId = route.params?.savedModelId;
    const [saved, setSaved] = useState<SavedModel | undefined>(undefined);
    // 最新已保存记录的镜像：提交失败时用它把「目标采样」退回已保存值。
    const savedRef = useRef<SavedModel | undefined>(undefined);
    const [protocol, setProtocol] = useState<LlmProtocolKind>('openai');
    const [loading, setLoading] = useState(true);
    const [resetting, setResetting] = useState(false);
    // 采样的「目标值」：每次提交同步记下，步进器各行各自排队，后一行以前一行的目标值为底合并，不拿旧闭包。
    const samplingRef = useRef<ReturnType<typeof SavedModelSettings.sampling>>({enabled: false});
    // 所有设置写入排成一条链：跨行的两次提交不会并发落到服务层，后写的不会被先发的覆盖。
    const writeChainRef = useRef<Promise<unknown>>(Promise.resolve());
    // 选项译文在渲染期求值（ui-copy/i18n-1：不在模块 import 期冻结）；引用稳住，选择弹层不会反复重拉。
    const tokenCounterItems = useMemo<ReadonlyArray<PreferencePickerItem<TokenizerOverride>>>(() => TOKEN_COUNTER_MODE_SELECT_OPTIONS.map(option => ({value: option.value, label: coreT(option.label), icon: COUNTER_MODE_ICONS[option.value]})), []);
    const thinkingLevelOptions = useMemo(() => THINKING_LEVEL_SELECT_OPTIONS.map(option => ({value: option.value, label: coreT(option.label)})), []);


    const load = useCallback(async () => {
        if (!savedModelId) {
            setLoading(false);
            return;
        }
        setLoading(true);
        try {
            const got = await Services.get('providers').providerModels.getSavedById(savedModelId);
            // nm-throw: keep — 本项目约定：UI 回调解包边界，失败位转 throw 交紧邻 catch toast（多步回源共用一个失败出口；React 回调，调用方改不动）
            if (!got.ok) throw got.error;
            if (got.value == null) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.load_failed"}), coreT({key: "ui.sampling.model_missing"})), {kind: 'error'});
                return;
            }
            const gotProvider = await Services.get('providers').providers.get(got.value.providerId);
            // nm-throw: keep — UI 回调解包边界：同上，交本地 catch toast
            if (!gotProvider.ok) throw gotProvider.error;
            setProtocol(gotProvider.value.protocol);
            savedRef.current = got.value;
            samplingRef.current = SavedModelSettings.sampling(got.value.settings);
            setSaved(got.value);
        } catch (error) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.load_failed"}), error), {kind: 'error'});
        } finally {
            setLoading(false);
        }
    }, [savedModelId, showToast]);

    useEffect(() => {
        load().catch(() => undefined);
    }, [load]);

    useEffect(() => {
        if (!savedModelId) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.error"}), coreT({key: "ui.sampling.saved_model_id_missing"})), {kind: 'error'});
            navigation.goBack();
        }
    }, [savedModelId, navigation, showToast]);

    /**
     * 每一行只提交自己的那一片设置；成功后用返回的记录刷新各行。写入排成一条链（见 writeChainRef），
     * 成功后采样的目标值对齐服务端返回值，失败则退回最新已保存值。
     */
    const commitSettings = useCallback(
        (patch: SavedModelSettingsPatch): Promise<Result<void, Error>> => {
            const write = async (): Promise<Result<void, Error>> => {
                if (!savedModelId) {
                    return Result.err(new Error(coreT({key: "ui.sampling.saved_model_id_missing"})));
                }
                const stored = await Services.get('providers').providerModels.updateSettings(savedModelId, patch);
                if (!stored.ok) {
                    samplingRef.current = savedRef.current ? SavedModelSettings.sampling(savedRef.current.settings) : {enabled: false};
                    return Result.err(stored.error);
                }
                savedRef.current = stored.value;
                samplingRef.current = SavedModelSettings.sampling(stored.value.settings);
                setSaved(stored.value);
                return Result.ok(undefined);
            };
            const queued = writeChainRef.current.then(write, write);
            writeChainRef.current = queued;
            return queued;
        },
        [savedModelId],
    );

    /** 采样字段被拨动或开关切换：以最新目标值为底合并出下一份参数，再整份提交。 */
    const commitSampling = useCallback(
        (apply: (prev: ModelSamplingParams | undefined) => ModelSamplingParams | undefined): Promise<Result<void, Error>> => {
            const current = samplingRef.current;
            const params = apply(current.enabled ? current.params : undefined);
            samplingRef.current = params ? {enabled: true, params} : {enabled: false};
            return commitSettings({sampling: samplingRef.current});
        },
        [commitSettings],
    );

    const handleResetSamplingDefaults = async () => {
        if (!savedModelId) {
            return;
        }
        setResetting(true);
        try {
            const updated = await Services.get('providers').providerModels.resetContextWindowToDefault(savedModelId);
            // nm-throw: keep — 本项目约定：UI 回调解包边界，失败位转 throw 交紧邻 catch toast（多步回源共用一个失败出口；React 回调，调用方改不动）
            if (!updated.ok) throw updated.error;
            const cleared = await Services.get('providers').providerModels.updateSettings(savedModelId, {sampling: {enabled: false}});
            // nm-throw: keep — UI 回调解包边界：同上，交本地 catch toast
            if (!cleared.ok) throw cleared.error;
            savedRef.current = cleared.value;
            samplingRef.current = SavedModelSettings.sampling(cleared.value.settings);
            setSaved(cleared.value);
            showToast(coreT({key: "ui.sampling.reset_done"}), {kind: 'success'});
        } catch (error) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.restore_failed"}), error), {kind: 'error'});
        } finally {
            setResetting(false);
        }
    };

    /** 模型名称单独走 editSaved；其余设置都走 commitSettings。 */
    const commitName = useCallback(
        async (next: string): Promise<Result<void, Error>> => {
            if (!savedModelId) {
                return Result.err(new Error(coreT({key: "ui.sampling.saved_model_id_missing"})));
            }
            const updated = await Services.get('providers').providerModels.editSaved(savedModelId, next.trim());
            if (!updated.ok) {
                return Result.err(updated.error);
            }
            setSaved(updated.value);
            savedRef.current = updated.value;
            samplingRef.current = SavedModelSettings.sampling(updated.value.settings);
            return Result.ok(undefined);
        },
        [savedModelId],
    );

    /** 删除当前模型：确认后删库并退回上一页（来源页聚焦时自行重载列表）；失败留在本页并提示。 */
    const handleDelete = useCallback(async () => {
        if (savedModelId === undefined || saved === undefined) {
            return;
        }
        const picked = await AppConfirm.confirm({title: coreT({key: "ui.provider.delete_model_title"}), message: coreT({key: "ui.common.delete_named_confirm", params: {name: saved.modelName}}), cancel: {label: coreT({key: "ui.common.cancel"})}, confirm: {label: coreT({key: "ui.common.delete"}), danger: true}});
        if (picked !== 'confirm') {
            return;
        }
        const deleted = await Services.get('providers').providerModels.deleteSaved(savedModelId);
        if (!deleted.ok) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), deleted.error), {kind: 'error'});
            return;
        }
        navigation.goBack();
    }, [savedModelId, saved, navigation, showToast]);

    // 顶栏右侧给「删除」（记录读到后才出现）；标题沿用导航配置里的默认值。
    const setStackOverride = useStackOverrideSetter();
    const syncHeader = useCallback(() => {
        setStackOverride({action: saved ? <IconButton line="trash" tone="danger" accessibilityLabel={coreT({key: "ui.common.delete"})} testID="model-sampling-delete" onPress={() => void handleDelete()} /> : undefined});
        return () => setStackOverride(undefined);
    }, [setStackOverride, saved, handleDelete]);
    useFocusEffect(syncHeader);

    const modelNameLabel = coreT({key: "ui.common.model_name"});
    const contextLabel = coreT({key: "ui.sampling.context_limit_label"});
    const counterLabel = coreT({key: "ui.sampling.counting_method_label"});
    const thinkingLabel = coreT({key: "ui.sampling.thinking_effort_label"});

    if (saved === undefined || savedModelId === undefined) {
        return (
            <SettingsPage testID="model-sampling">
                <ListStateView kind={loading ? 'loading' : 'error'} message={loading ? undefined : coreT({key: "ui.common.load_failed"})} actionLabel={coreT({key: "ui.common.retry"})} onAction={() => void load()} testID="model-sampling-state" />
            </SettingsPage>
        );
    }

    const vendorModelId = saved.vendorModelId;
    const sampling = SavedModelSettings.sampling(saved.settings);
    // 「已自定义」= 采样打开且保存过显式参数（与 ProviderDetail 行徽标 hasSampling 同判据）；只有 enabled 没有 params 的记录按协议默认处理。
    const samplingCustomized = Boolean(sampling.enabled && sampling.params);

    return (
        <SettingsPage testID="model-sampling">
            <PreferenceGroup testID="model-sampling-model">
                <PreferenceGroupHeader title={coreT({key: "ui.common.model"})} status={saved.enabled ? undefined : coreT({key: "ui.provider.disabled_tag"})} statusTone={saved.enabled ? 'tertiary' : 'warning'} testID="model-sampling-model-header" />
                <PreferenceTextRow
                    testID="model-sampling-name"
                    accessibilityLabel={modelNameLabel}
                    title={modelNameLabel}
                    placeholder={modelNameLabel}
                    preference={{mode: 'commit', value: saved.modelName, onCommit: commitName}}
                    validate={value => (value.trim() ? undefined : coreT({key: "ui.sampling.name_required"}))}
                />
                {vendorModelId ? <PreferenceRow testID="model-sampling-vendor-id" accessibilityLabel={coreT({key: "ui.sampling.vendor_id_label"})} title={coreT({key: "ui.sampling.vendor_id_label"})} value={vendorModelId} disabled /> : null}
            </PreferenceGroup>
            <PreferenceGroup testID="model-sampling-budget">
                <PreferenceGroupHeader title={coreT({key: "ui.sampling.internal_budget_section"})} testID="model-sampling-budget-header" />
                <PreferenceTextRow testID="model-sampling-context" accessibilityLabel={contextLabel} title={contextLabel} keyboardType="number-pad" placeholder="0" preference={{mode: 'commit', value: String(SavedModelSettings.contextWindowTokens(saved.settings)), onCommit: next => commitSettings({contextWindowTokens: Number(next)})}} validate={value => (Number.isInteger(Number(value)) && Number(value) > 0 ? undefined : coreT({key: "ui.sampling.context_limit_positive"}))} />
                <PreferencePickerRow testID="model-sampling-counter" accessibilityLabel={counterLabel} title={counterLabel} items={tokenCounterItems} sheetTitle={coreT({key: "ui.sampling.token_counter_label"})} preference={{mode: 'commit', value: SavedModelSettings.tokenCounterMode(saved.settings), onCommit: next => commitSettings({tokenCounterMode: next})}} />
            </PreferenceGroup>
            <PreferenceGroup testID="model-sampling-generation">
                <PreferenceGroupHeader title={coreT({key: "ui.sampling.generation_section"})} status={samplingCustomized ? coreT({key: "ui.sampling.status_customized"}) : coreT({key: "ui.sampling.status_protocol_default"})} statusTone={samplingCustomized ? 'primary' : 'tertiary'} testID="model-sampling-generation-header" />
                <PreferenceSegmentRow testID="model-sampling-thinking" accessibilityLabel={thinkingLabel} title={thinkingLabel} options={thinkingLevelOptions} preference={{mode: 'commit', value: SavedModelSettings.thinkingLevel(saved.settings), onCommit: next => commitSettings({thinkingLevel: next})}} />
                <SamplingForm protocol={protocol} enabled={sampling.enabled} params={sampling.enabled ? sampling.params : undefined} onCommit={commitSampling} />
                {sampling.enabled ? <PreferenceRow testID="model-sampling-reset" accessibilityLabel={coreT({key: "ui.common.reset_default"})} title={resetting ? coreT({key: "ui.common.restoring"}) : coreT({key: "ui.common.reset_default"})} danger onPress={() => void handleResetSamplingDefaults()} disabled={resetting} /> : null}
            </PreferenceGroup>
        </SettingsPage>
    );
}
