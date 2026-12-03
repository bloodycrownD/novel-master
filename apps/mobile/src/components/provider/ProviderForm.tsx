/**
 * 服务商新建 / 编辑共用的行集合（受控组件）：只渲染分组片段，不带页面容器与底部按钮。
 * 新建页传 onChange（草稿模式，整份表单在点「新建」时一起提交）；详情页传 commit（每行确定即提交自己的字段）。
 */
import React from 'react';
import {type LlmProtocolKind} from '@novel-master/core/llm-protocol';
import type {Result} from '@novel-master/core/errors';
import {ApiKeyStatusTag} from './ApiKeyStatusTag';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceLongTextRow} from '@/ui/preference-row/PreferenceLongTextRow';
import {PreferenceRow} from '@/ui/preference-row/PreferenceRow';
import {PreferenceSegmentRow} from '@/ui/preference-row/PreferenceSegmentRow';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';
import type {Preference} from '@/ui/preference-row/preference-value';
import {coreT} from '@/i18n/core';

const PROTOCOLS: LlmProtocolKind[] = ['openai', 'anthropic', 'gemini'];

export type ProviderFormValues = {
    displayName: string;
    protocol: LlmProtocolKind;
    baseUrl: string;
    apiKey: string;
    headersJson: string;
    bodyParamsJson: string;
};

export type ProviderFormField = keyof ProviderFormValues;

export const EMPTY_PROVIDER_FORM: ProviderFormValues = {
    displayName: '',
    protocol: 'openai',
    baseUrl: '',
    apiKey: '',
    headersJson: '',
    bodyParamsJson: '',
};

type Props = {
    mode: 'create' | 'edit';
    values: ProviderFormValues;
    /** 草稿模式：某一行改了就把该项写回页面草稿。 */
    onChange?: (patch: Partial<ProviderFormValues>) => void;
    /** 立即生效模式：某一行确定后只提交自己的字段，由页面落盘。 */
    commit?: (patch: Partial<ProviderFormValues>) => Promise<Result<void, Error>>;
    /** 行内校验：返回错误文案即拒绝提交。 */
    validate?: (field: ProviderFormField, value: string) => string | undefined;
    isBuiltin?: boolean;
    apiKeyStatus?: 'set' | 'not set';
    disabled?: boolean;
};

// 偏离登记：文件名 ProviderForm 与组件同名，tsx helper namespace 不得撞组件名，
// 按内容主体（provider 表单值 ↔ wire 转换）起名 ProviderFormMapper。
export namespace ProviderFormMapper {
    export function parseHeadersJson(raw: string): Record<string, string> | undefined {
        const trimmed = raw.trim();
        if (!trimmed) {
            return undefined;
        }
        const parsed = JSON.parse(trimmed) as unknown;
        if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) {
            // nm-throw: keep — 表单校验槽位：已知业务失败，但消费通道是调用方 UI catch（onSubmit→toast / 行内 validate），改 Result 需跨分片连带
            throw new Error(coreT({key: "ui.provider.headers_not_object"}));
        }
        const out: Record<string, string> = {};
        for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
            if (typeof value !== 'string') {
                // nm-throw: keep — 表单校验槽位：同上，交调用方收口
                throw new Error(coreT({key: "ui.provider.header_value_not_string", params: {name: key}}));
            }
            out[key] = value;
        }
        return out;
    }

    /**
     * 自定义参数：必须是 JSON 对象，值任意 JSON（boolean/number/嵌套对象均可）。
     * 空文本返回显式空对象（保存即可清空，区别于 headers 的「空文本不修改」）。
     */
    export function parseBodyParamsJson(raw: string): Record<string, unknown> {
        const trimmed = raw.trim();
        if (!trimmed) {
            return {};
        }
        const parsed = JSON.parse(trimmed) as unknown;
        if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) {
            // nm-throw: keep — 表单校验槽位：已知业务失败，消费通道是调用方 UI catch（onSubmit→toast / 行内 validate），保持 throw 通道与 JSON.parse 一致
            throw new Error(coreT({key: "ui.provider.body_params_not_object"}));
        }
        return parsed as Record<string, unknown>;
    }

    export function toCreateInput(values: ProviderFormValues) {
        const displayName = values.displayName.trim();
        const baseUrl = values.baseUrl.trim();
        const apiKey = values.apiKey.trim();
        if (!displayName || !baseUrl) {
            // nm-throw: keep — 表单校验槽位：消费方 ProviderCreateScreen.tsx（跨分片）以 UI catch 收口，改 Result 需跨分片连带，不改签名
            throw new Error(coreT({key: "ui.provider.name_baseurl_required"}));
        }
        if (!apiKey) {
            // nm-throw: keep — 表单校验槽位：同上，交跨分片调用方 UI catch 收口
            throw new Error(coreT({key: "ui.provider.api_key_required"}));
        }
        return {
            protocol: values.protocol,
            baseUrl,
            displayName,
            apiKey,
            headers: ProviderFormMapper.parseHeadersJson(values.headersJson),
            bodyParams: ProviderFormMapper.parseBodyParamsJson(values.bodyParamsJson),
        };
    }
}

/** 把单个字段的新值包成只含这一项的 patch（计算键在 TS 里推不出具名键，运行时形状就是这一项）。 */
function singleField<K extends ProviderFormField>(field: K, value: ProviderFormValues[K]): Partial<ProviderFormValues> {
    return {[field]: value} as Partial<ProviderFormValues>;
}

function fieldPreference<K extends ProviderFormField>(values: ProviderFormValues, field: K, onChange: Props['onChange'], commit: Props['commit']): Preference<ProviderFormValues[K]> {
    if (commit != null) {
        return {mode: 'commit', value: values[field], onCommit: next => commit(singleField(field, next))};
    }
    return {mode: 'draft', value: values[field], onChange: next => onChange?.(singleField(field, next))};
}

export function ProviderForm({mode, values, onChange, commit, validate, isBuiltin = false, apiKeyStatus, disabled = false}: Props) {
    // Base URL、API Key、Headers JSON 是服务商后台的通用叫法，沿用英文标签。
    const validateField = (field: ProviderFormField) => (value: string) => validate?.(field, value);

    return (
        <>
            <PreferenceGroup title={coreT({key: "ui.provider.connect_section"})} hint={mode === 'edit' && isBuiltin ? coreT({key: "ui.provider.builtin_protocol_hint"}) : undefined}>
                <PreferenceTextRow testID="provider-form-name" accessibilityLabel={coreT({key: "ui.provider.name_label"})} title={coreT({key: "ui.provider.name_label"})} placeholder={coreT({key: "ui.provider.name_placeholder"})} autoCapitalize="none" autoCorrect={false} preference={fieldPreference(values, 'displayName', onChange, commit)} validate={validateField('displayName')} disabled={disabled} />
                <PreferenceSegmentRow testID="provider-form-protocol" accessibilityLabel={coreT({key: "ui.provider.protocol_label"})} title={coreT({key: "ui.provider.protocol_label"})} options={PROTOCOLS.map(protocol => ({value: protocol, label: protocol}))} preference={fieldPreference(values, 'protocol', onChange, commit)} disabled={disabled || (mode === 'edit' && isBuiltin)} />
                <PreferenceTextRow testID="provider-form-base-url" accessibilityLabel="Base URL" title="Base URL" placeholder="https://api.example.com/v1" autoCapitalize="none" autoCorrect={false} preference={fieldPreference(values, 'baseUrl', onChange, commit)} validate={validateField('baseUrl')} disabled={disabled} />
            </PreferenceGroup>
            <PreferenceGroup title={coreT({key: "ui.provider.auth_section"})}>
                {mode === 'edit' && apiKeyStatus != null ? <PreferenceRow testID="provider-form-status" accessibilityLabel={coreT({key: "ui.provider.status_label"})} title={coreT({key: "ui.provider.status_label"})} control={<ApiKeyStatusTag status={apiKeyStatus} />} /> : null}
                <PreferenceTextRow testID="provider-form-api-key" accessibilityLabel="API Key" title="API Key" help={mode === 'edit' ? coreT({key: "ui.provider.api_key_keep_hint"}) : coreT({key: "ui.provider.api_key_required_hint"})} secure autoCapitalize="none" autoCorrect={false} preference={fieldPreference(values, 'apiKey', onChange, commit)} validate={validateField('apiKey')} disabled={disabled} />
            </PreferenceGroup>
            <PreferenceGroup title={coreT({key: "ui.nav.settings_advanced"})}>
                <PreferenceLongTextRow testID="provider-form-headers" accessibilityLabel="Headers JSON" title="Headers JSON" help={coreT({key: "ui.provider.custom_params_optional"})} placeholder='{"X-Custom":"value"}' autoCapitalize="none" autoCorrect={false} preference={fieldPreference(values, 'headersJson', onChange, commit)} validate={validateField('headersJson')} disabled={disabled} />
                <PreferenceLongTextRow testID="provider-form-body-params" accessibilityLabel={coreT({key: "ui.provider.custom_params_label"})} title={coreT({key: "ui.provider.custom_params_label"})} help={coreT({key: "ui.provider.custom_params_hint"})} placeholder='{"tool_stream": true}' autoCapitalize="none" autoCorrect={false} preference={fieldPreference(values, 'bodyParamsJson', onChange, commit)} validate={validateField('bodyParamsJson')} disabled={disabled} />
            </PreferenceGroup>
        </>
    );
}
