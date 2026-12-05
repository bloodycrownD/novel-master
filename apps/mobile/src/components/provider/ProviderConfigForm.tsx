/**
 * 服务商配置表单（风格稿 provider-form 第 2 版 + provider-editors 屏 1）：分组方案 1——
 * 组名是卡内第一行，连接 / 认证 / 高级三张卡，组名行右侧带状态（认证组「已连接」、高级组「可选」）。
 * 每行右侧显示当前值摘要（名称：值；接口地址：截断；API Key：首尾各露几位打码；请求头 / 自定义参数：「N 项」），
 * 行尾箭头。输入方式不变：点一行 → 弹窗 → 点确定才保存（协议行仍是分段按钮）；表单没有保存按钮。
 * 「请求头」「自定义参数」两行跳独立的键值列表页（KeyValueListScreen）。
 */
import React, {useState} from 'react';
import type {LlmProtocolKind} from '@novel-master/core/llm-protocol';
import type {Result} from '@novel-master/core/errors';
import type {LlmProvider} from '@novel-master/core/provider';
import {coreT} from '@/i18n/core';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceGroupHeader} from '@/ui/preference-row/PreferenceGroupHeader';
import {PreferenceRow} from '@/ui/preference-row/PreferenceRow';
import {PreferenceSegmentRow} from '@/ui/preference-row/PreferenceSegmentRow';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';
import type {Preference} from '@/ui/preference-row/preference-value';
import {TextInputDialog} from '@/ui/dialog/TextInputDialog';
import {useToast} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';

/** 本表单逐行提交的字段（请求头 / 自定义参数走键值列表页，不在 patch 里）。 */
export type ProviderConfigPatch = {displayName?: string; protocol?: LlmProtocolKind; baseUrl?: string; apiKey?: string};

type Props = {
    provider: LlmProvider;
    /** 当前 API Key 状态（认证组「已连接」与打码摘要共用）。 */
    apiKeyStatus: 'set' | 'not set';
    /** 本会话输入过的密钥（已存密钥不回显，只用于行上首尾打码）。 */
    apiKeyInput: string;
    /** 立即生效模式：某一行确定后只提交自己的字段，由页面落盘。 */
    commit: (patch: ProviderConfigPatch) => Promise<Result<void, Error>>;
    isBuiltin: boolean;
    onOpenHeaders: () => void;
    onOpenBodyParams: () => void;
};

const PROTOCOLS: LlmProtocolKind[] = ['openai', 'anthropic', 'gemini'];
const SECURE_MASK = '\u2022'.repeat(8);
/** 首尾各露 4 位的最短密钥长度（更短的密钥直接整串打码，避免首尾重叠）。 */
const REVEAL_MIN_LENGTH = 13;

export function ProviderConfigForm({provider, apiKeyStatus, apiKeyInput, commit, isBuiltin, onOpenHeaders, onOpenBodyParams}: Props) {
    const {showToast} = useToast();
    const [apiKeyDialogOpen, setApiKeyDialogOpen] = useState(false);

    const textPreference = (field: 'displayName' | 'baseUrl'): Preference<string> => ({mode: 'commit', value: provider[field], onCommit: next => commit({[field]: next})});
    const requireFilled = (value: string) => (value.trim() ? undefined : coreT({key: 'ui.provider.name_baseurl_required'}));
    const headersCount = Object.keys(provider.headers).length;
    const bodyParamsCount = Object.keys(provider.bodyParams ?? {}).length;

    // 行上摘要：本会话输入过的密钥首尾各露 4 位（a1f3••••••••••9021）；已存密钥不回显、整串打码；没设过给「未设置」。
    let apiKeyShown: string;
    if (apiKeyInput) {
        apiKeyShown = apiKeyInput.length < REVEAL_MIN_LENGTH ? SECURE_MASK : `${apiKeyInput.slice(0, 4)}${'\u2022'.repeat(10)}${apiKeyInput.slice(-4)}`;
    } else if (apiKeyStatus === 'set') {
        apiKeyShown = SECURE_MASK;
    } else {
        apiKeyShown = coreT({key: 'ui.provider.not_set'});
    }

    return (
        <>
            <PreferenceGroup testID="provider-form-connect">
                <PreferenceGroupHeader title={coreT({key: 'ui.provider.connect_section'})} />
                <PreferenceTextRow testID="provider-form-name" accessibilityLabel={coreT({key: 'ui.provider.name_label'})} title={coreT({key: 'ui.provider.name_label'})} placeholder={coreT({key: 'ui.provider.name_placeholder'})} autoCapitalize="none" autoCorrect={false} preference={textPreference('displayName')} validate={requireFilled} />
                <PreferenceSegmentRow testID="provider-form-protocol" accessibilityLabel={coreT({key: 'ui.provider.protocol_label'})} title={coreT({key: 'ui.provider.protocol_label'})} help={isBuiltin ? coreT({key: 'ui.provider.builtin_protocol_hint'}) : undefined} options={PROTOCOLS.map(protocol => ({value: protocol, label: protocol}))} preference={{mode: 'commit', value: provider.protocol, onCommit: next => commit({protocol: next})}} disabled={isBuiltin} />
                <PreferenceTextRow testID="provider-form-base-url" accessibilityLabel="Base URL" title="Base URL" placeholder="https://api.example.com/v1" autoCapitalize="none" autoCorrect={false} preference={textPreference('baseUrl')} validate={requireFilled} dialogOptions={{multiline: true, rows: 3, monospace: true, paste: true, clearable: true}} />
            </PreferenceGroup>
            <PreferenceGroup testID="provider-form-auth">
                <PreferenceGroupHeader title={coreT({key: 'ui.provider.auth_section'})} status={apiKeyStatus === 'set' ? coreT({key: 'ui.provider.connected'}) : coreT({key: 'ui.provider.not_connected'})} statusTone={apiKeyStatus === 'set' ? 'success' : 'tertiary'} />
                <PreferenceRow testID="provider-form-api-key" accessibilityLabel="API Key" title="API Key" value={apiKeyShown} valueEmpty={!apiKeyInput && apiKeyStatus !== 'set'} chevron onPress={() => setApiKeyDialogOpen(true)} />
            </PreferenceGroup>
            <PreferenceGroup testID="provider-form-advanced">
                <PreferenceGroupHeader title={coreT({key: 'ui.nav.settings_advanced'})} status={coreT({key: 'ui.provider.optional'})} />
                <PreferenceRow testID="provider-form-headers" accessibilityLabel={coreT({key: 'ui.provider.headers_label'})} title={coreT({key: 'ui.provider.headers_label'})} value={coreT({key: 'ui.provider.entries_count', params: {count: String(headersCount)}})} valueEmpty={headersCount === 0} chevron onPress={onOpenHeaders} />
                <PreferenceRow testID="provider-form-body-params" accessibilityLabel={coreT({key: 'ui.provider.custom_params_label'})} title={coreT({key: 'ui.provider.custom_params_label'})} value={coreT({key: 'ui.provider.entries_count', params: {count: String(bodyParamsCount)}})} valueEmpty={bodyParamsCount === 0} chevron onPress={onOpenBodyParams} />
            </PreferenceGroup>
            <TextInputDialog
                visible={apiKeyDialogOpen}
                title="API Key"
                subtitle={coreT({key: 'ui.provider.api_key_keep_hint'})}
                label="API Key"
                autoCapitalize="none"
                autoCorrect={false}
                monospace
                secureToggle
                initialValue=""
                validate={value => (value.trim() ? undefined : coreT({key: 'ui.provider.change_required'}))}
                testID="provider-form-api-key-dialog"
                onCancel={() => setApiKeyDialogOpen(false)}
                onSubmit={next => {
                    setApiKeyDialogOpen(false);
                    void commit({apiKey: next}).then(result => {
                        if (result.ok) {
                            showToast(coreT({key: 'ui.common.field_saved', params: {name: 'API Key'}}), {kind: 'success'});
                        } else {
                            showToast(ToastMessage.toast(coreT({key: 'ui.common.set_failed'}), result.error), {kind: 'error'});
                        }
                    });
                }}
            />
        </>
    );
}
