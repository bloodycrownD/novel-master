/**
 * 服务商配置表单（风格稿 provider-form 第 2 版 + provider-editors 屏 1）：连接 / 认证（/ 高级）分组卡片，
 * 组名是卡内第一行并带状态，每行右侧显示当前值摘要（名称：值；接口地址：截断；API Key：首尾各露几位
 * 打码），行尾箭头；输入方式是点一行 → 弹窗 → 点确定（协议行是分段按钮）。两种模式共用同一套行 JSX：
 * - mode='commit'（详情页「服务商配置」页签）：逐行确定即落盘，认证组显示连接状态，
 *   高级组（请求头 / 自定义参数）渲染，两行跳独立的键值列表页（KeyValueListScreen）。
 * - mode='draft'（新建服务商页）：值由页面草稿持有（value + onChange(patch)，受控、不落盘、
 *   不弹「已保存」），认证组恒「未连接」；高级组不渲染——请求头 / 自定义参数要 providerId，
 *   创建完成后进详情页再设置。
 */
import React, {useState} from 'react';
import {Alert, Pressable, Text, View} from 'react-native';
import type {LlmProtocolKind} from '@novel-master/core/model/llm';
import type {AppError, Result} from '@novel-master/core/common';
import type {LlmProvider} from '@novel-master/core/model/provider';
import {coreT} from '@/lib/utils/i18n/core';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceGroupHeader} from '@/ui/preference-row/PreferenceGroupHeader';
import {PreferenceRow} from '@/ui/preference-row/PreferenceRow';
import {PreferenceSegmentRow} from '@/ui/preference-row/PreferenceSegmentRow';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';
import type {Preference} from '@/lib/logic/preference/preference-value';
import {AppDialog} from '@/ui/dialog/AppDialog';
import {DialogField} from '@/ui/dialog/TextInputDialog';
import {Button as AppButton} from '@/ui/button/Button';
import {LineIcon} from '@/ui/icons/line-icons';
import {useTheme} from '@/ui/theme/ThemeContext';
import {useToast} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {providerConfigFormStyles as styles} from '@/styles/components/provider/provider-config-form.styles';

/** 本表单逐行提交 / 草稿回写的字段（请求头 / 自定义参数走键值列表页，不在 patch 里）。 */
export type ProviderConfigPatch = {displayName?: string; protocol?: LlmProtocolKind; baseUrl?: string; apiKey?: string};

/** 新建页草稿：四个必填字段的当前值（协议默认 openai）。 */
export type ProviderCreateDraft = {displayName: string; protocol: LlmProtocolKind; baseUrl: string; apiKey: string};
export const EMPTY_PROVIDER_DRAFT: ProviderCreateDraft = {displayName: '', protocol: 'openai', baseUrl: '', apiKey: ''};

type CommitProps = {
    /** 详情页模式：逐行确定即落盘，高级组渲染。 */
    mode: 'commit';
    provider: LlmProvider;
    /** 当前 API Key 状态（认证组「已连接」与打码摘要共用）。 */
    apiKeyStatus: 'set' | 'not set';
    /** 本会话输入过的密钥（已存密钥不回显，只用于行上首尾打码）。 */
    apiKeyInput: string;
    /** 某一行确定后只提交自己的字段，由页面落盘。 */
    commit: (patch: ProviderConfigPatch) => Promise<Result<void, Error>>;
    /** 读这个服务商已保存的密钥明文（「显示」确认后调用；没保存为 null）。 */
    revealApiKey: () => Promise<Result<string | null, AppError>>;
    isBuiltin: boolean;
    onOpenHeaders: () => void;
    onOpenBodyParams: () => void;
};

type DraftProps = {
    /** 新建页模式：受控草稿，改了回调不落盘；高级组不渲染（没有 providerId）。 */
    mode: 'draft';
    value: ProviderCreateDraft;
    onChange: (patch: ProviderConfigPatch) => void;
};

export type ProviderConfigFormProps = CommitProps | DraftProps;

const PROTOCOLS: LlmProtocolKind[] = ['openai', 'anthropic', 'gemini'];
const SECURE_MASK = '\u2022'.repeat(8);
/** 首尾各露 4 位的最短密钥长度（更短的密钥直接整串打码，避免首尾重叠）。 */
const REVEAL_MIN_LENGTH = 13;

/** 把单个字段的新值包成只含这一项的 patch（计算键在 TS 里推不出具名键，运行时形状就是这一项）。 */
function singleFieldPatch<K extends keyof ProviderConfigPatch>(field: K, next: ProviderConfigPatch[K]): ProviderConfigPatch {
    return {[field]: next} as ProviderConfigPatch;
}

export function ProviderConfigForm(props: ProviderConfigFormProps) {
    const {showToast} = useToast();
    const {tokens} = useTheme();
    const [apiKeyDialogOpen, setApiKeyDialogOpen] = useState(false);
    const [apiKeyDraft, setApiKeyDraft] = useState('');
    const [apiKeyTouched, setApiKeyTouched] = useState(false);
    const [apiKeyRevealed, setApiKeyRevealed] = useState(false);
    const requireFilled = (value: string) => (value.trim() ? undefined : coreT({key: 'ui.provider.name_baseurl_required'}));
    // API Key 弹窗的空值提示两种模式不同：草稿是必填（「请填写 API Key」），已存密钥是不能空改（「请至少修改一项」）。
    const apiKeyEmptyMessage = coreT({key: props.mode === 'draft' ? 'ui.provider.api_key_required' : 'ui.provider.change_required'});
    const apiKeyProblem = apiKeyDraft.trim() ? undefined : apiKeyEmptyMessage;

    // 两种模式的差异全部收进这段分支（值来源、提交出口、认证状态与高级组数据），之后的行 JSX 完全共用。
    let textPreference: (field: 'displayName' | 'baseUrl') => Preference<string>;
    let protocolPreference: Preference<LlmProtocolKind>;
    let submitApiKey: (next: string) => void;
    let apiKeyInput = '';
    let apiKeyStatus: 'set' | 'not set' = 'not set';
    let isBuiltin = false;
    let headersCount = 0;
    let bodyParamsCount = 0;
    if (props.mode === 'draft') {
        const draft = props.value;
        const apply = props.onChange;
        apiKeyInput = draft.apiKey;
        textPreference = field => ({mode: 'draft', value: draft[field], onChange: next => apply(singleFieldPatch(field, next))});
        protocolPreference = {mode: 'draft', value: draft.protocol, onChange: next => apply(singleFieldPatch('protocol', next))};
        submitApiKey = next => apply(singleFieldPatch('apiKey', next));
    } else {
        const live = props.provider;
        const commitPatch = props.commit;
        apiKeyInput = props.apiKeyInput;
        apiKeyStatus = props.apiKeyStatus;
        isBuiltin = props.isBuiltin;
        headersCount = Object.keys(live.headers).length;
        bodyParamsCount = Object.keys(live.bodyParams ?? {}).length;
        textPreference = field => ({mode: 'commit', value: live[field], onCommit: next => commitPatch(singleFieldPatch(field, next))});
        protocolPreference = {mode: 'commit', value: live.protocol, onCommit: next => commitPatch(singleFieldPatch('protocol', next))};
        submitApiKey = next => {
            void commitPatch(singleFieldPatch('apiKey', next)).then(result => {
                if (result.ok) {
                    showToast(coreT({key: 'ui.common.field_saved', params: {name: coreT({key: 'ui.provider.api_key_label'})}}), {kind: 'success'});
                } else {
                    showToast(ToastMessage.toast(coreT({key: 'ui.common.set_failed'}), result.error), {kind: 'error'});
                }
            });
        };
    }

    // 行上摘要：本会话输入过的密钥首尾各露 4 位（a1f3••••••••••9021，更短的整串打码）；已存密钥不回显、整串打码；没设过给「未设置」。
    let apiKeyShown: string;
    if (apiKeyInput) {
        apiKeyShown = apiKeyInput.length < REVEAL_MIN_LENGTH ? SECURE_MASK : `${apiKeyInput.slice(0, 4)}${'\u2022'.repeat(10)}${apiKeyInput.slice(-4)}`;
    } else if (apiKeyStatus === 'set') {
        apiKeyShown = SECURE_MASK;
    } else {
        apiKeyShown = coreT({key: 'ui.provider.not_set'});
    }

    const openApiKeyDialog = () => {
        setApiKeyDraft(props.mode === 'draft' ? props.value.apiKey : '');
        setApiKeyTouched(false);
        setApiKeyRevealed(false);
        setApiKeyDialogOpen(true);
    };
    const submitApiKeyDialog = () => {
        if (apiKeyProblem != null) {
            return;
        }
        setApiKeyDialogOpen(false);
        submitApiKey(apiKeyDraft);
    };
    const revealSavedApiKey = async () => {
        if (props.mode !== 'commit') {
            return;
        }
        const revealed = await props.revealApiKey();
        if (!revealed.ok) {
            showToast(ToastMessage.toast(coreT({key: 'ui.common.load_failed'}), revealed.error), {kind: 'error'});
            return;
        }
        if (revealed.value == null) {
            showToast(coreT({key: 'ui.provider.no_saved_api_key'}), {kind: 'info'});
            return;
        }
        setApiKeyDraft(revealed.value);
        setApiKeyTouched(true);
        setApiKeyRevealed(true);
    };
    const confirmRevealSavedApiKey = () => {
        Alert.alert(coreT({key: 'ui.provider.show_api_key_confirm_title'}), coreT({key: 'ui.provider.show_api_key_confirm_msg'}), [
            {text: coreT({key: 'ui.common.cancel'}), style: 'cancel'},
            {text: coreT({key: 'ui.common.confirm'}), onPress: () => { void revealSavedApiKey(); }},
        ]);
    };

    return (
        <>
            <PreferenceGroup testID="provider-form-connect">
                <PreferenceGroupHeader title={coreT({key: 'ui.provider.connect_section'})} />
                <PreferenceTextRow testID="provider-form-name" accessibilityLabel={coreT({key: 'ui.provider.name_label'})} title={coreT({key: 'ui.provider.name_label'})} placeholder={coreT({key: 'ui.provider.name_placeholder'})} autoCapitalize="none" autoCorrect={false} preference={textPreference('displayName')} validate={requireFilled} />
                <PreferenceSegmentRow testID="provider-form-protocol" accessibilityLabel={coreT({key: 'ui.provider.protocol_label'})} title={coreT({key: 'ui.provider.protocol_label'})} options={PROTOCOLS.map(protocol => ({value: protocol, label: protocol}))} preference={protocolPreference} disabled={isBuiltin} />
                <PreferenceTextRow testID="provider-form-base-url" accessibilityLabel={coreT({key: 'ui.provider.base_url_label'})} title={coreT({key: 'ui.provider.base_url_label'})} placeholder="https://api.example.com/v1" autoCapitalize="none" autoCorrect={false} preference={textPreference('baseUrl')} validate={requireFilled} dialogOptions={{monospace: true, paste: true}} />
            </PreferenceGroup>
            <PreferenceGroup testID="provider-form-auth">
                <PreferenceGroupHeader title={coreT({key: 'ui.provider.auth_section'})} status={apiKeyStatus === 'set' ? coreT({key: 'ui.provider.connected'}) : coreT({key: 'ui.provider.not_connected'})} statusTone={apiKeyStatus === 'set' ? 'success' : 'tertiary'} />
                <PreferenceRow testID="provider-form-api-key" accessibilityLabel={coreT({key: 'ui.provider.api_key_label'})} title={coreT({key: 'ui.provider.api_key_label'})} value={apiKeyShown} valueEmpty={!apiKeyInput && apiKeyStatus !== 'set'} trailingIcon="chevron" onPress={openApiKeyDialog} />
            </PreferenceGroup>
            {props.mode === 'commit' ? (
                <PreferenceGroup testID="provider-form-advanced">
                    <PreferenceGroupHeader title={coreT({key: 'ui.nav.settings_advanced'})} status={coreT({key: 'ui.provider.optional'})} />
                    <PreferenceRow testID="provider-form-headers" accessibilityLabel={coreT({key: 'ui.provider.headers_label'})} title={coreT({key: 'ui.provider.headers_label'})} value={coreT({key: 'ui.provider.entries_count', params: {count: String(headersCount)}})} valueEmpty={headersCount === 0} trailingIcon="chevron" onPress={props.onOpenHeaders} />
                    <PreferenceRow testID="provider-form-body-params" accessibilityLabel={coreT({key: 'ui.provider.custom_params_label'})} title={coreT({key: 'ui.provider.custom_params_label'})} value={coreT({key: 'ui.provider.entries_count', params: {count: String(bodyParamsCount)}})} valueEmpty={bodyParamsCount === 0} trailingIcon="chevron" onPress={props.onOpenBodyParams} />
                </PreferenceGroup>
            ) : null}
            <AppDialog visible={apiKeyDialogOpen} title={coreT({key: 'ui.provider.api_key_label'})} onDismiss={() => setApiKeyDialogOpen(false)} testID="provider-form-api-key-dialog">
                <View style={styles.apiKeyDialogRow}>
                    <View style={styles.apiKeyField}>
                        <DialogField
                            testID="provider-form-api-key-dialog"
                            value={apiKeyDraft}
                            onChangeText={next => {
                                setApiKeyDraft(next);
                                setApiKeyTouched(true);
                            }}
                            error={apiKeyTouched ? apiKeyProblem : undefined}
                            label={coreT({key: 'ui.provider.api_key_label'})}
                            autoCapitalize="none"
                            autoCorrect={false}
                            secureTextEntry={!apiKeyRevealed}
                            monospace
                            onSubmitEditing={submitApiKeyDialog}
                        />
                    </View>
                    <View style={styles.apiKeyActions}>
                        <Pressable testID="provider-form-api-key-dialog-reveal" role="button" accessibilityLabel={coreT({key: apiKeyRevealed ? 'ui.common.hide' : 'ui.common.show'})} onPress={() => setApiKeyRevealed(prev => !prev)} hitSlop={6} style={styles.tailButton}>
                            <LineIcon name={apiKeyRevealed ? 'eye-off' : 'eye'} size={18} color={tokens.primary} />
                        </Pressable>
                        {props.mode === 'commit' ? (
                            <Pressable testID="provider-form-api-key-dialog-show" role="button" accessibilityLabel={coreT({key: 'ui.common.show'})} onPress={confirmRevealSavedApiKey} hitSlop={8} style={styles.tailButton}>
                                <Text style={styles.showText}>{coreT({key: 'ui.common.show'})}</Text>
                            </Pressable>
                        ) : null}
                    </View>
                </View>
                <View style={styles.actions}>
                    <AppButton mode="text" tone="neutral" testID="provider-form-api-key-dialog-cancel" onPress={() => setApiKeyDialogOpen(false)}>
                        {coreT({key: 'ui.common.cancel'})}
                    </AppButton>
                    <AppButton mode="contained" tone="primary" testID="provider-form-api-key-dialog-submit" disabled={apiKeyProblem != null} onPress={submitApiKeyDialog}>
                        {coreT({key: 'ui.common.confirm'})}
                    </AppButton>
                </View>
            </AppDialog>
        </>
    );
}
