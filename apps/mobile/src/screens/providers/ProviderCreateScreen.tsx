/**
 * 新建自定义服务商：草稿模式的 ProviderConfigForm（连接 / 认证两组四个字段；高级组的请求头 /
 * 自定义参数要 providerId，创建完成后进详情页再设置）+ 底部「创建」主按钮，四项必填齐了才可点。
 */
import React, {useState} from 'react';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {ProviderConfigForm, EMPTY_PROVIDER_DRAFT, type ProviderCreateDraft} from '@/components/provider/ProviderConfigForm';
import {useToast} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/lib/utils/i18n/core';
import {Services} from '@/lib/service/registry';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {SettingsFooter} from '@/ui/preference-row/SettingsFooter';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';

type Nav = NativeStackNavigationProp<RootStackParamList>;

export function ProviderCreateScreen() {
    const {showToast} = useToast();
    const navigation = useNavigation<Nav>();
    const [values, setValues] = useState<ProviderCreateDraft>(EMPTY_PROVIDER_DRAFT);
    const [saving, setSaving] = useState(false);
    // 协议是分段按钮恒合法；名称 / 接口地址 / API Key trim 后非空才可点「创建」（与旧 ProviderForm 的行内校验同规则）。
    const canCreate = Boolean(values.displayName.trim() && values.baseUrl.trim() && values.apiKey.trim());

    return (
        <SettingsPage
            testID="provider-create"
            footer={
                <SettingsFooter
                    label={coreT({key: 'ui.common.create'})}
                    loading={saving}
                    disabled={!canCreate}
                    onPress={async () => {
                        setSaving(true);
                        try {
                            // 通道与旧 ProviderForm.toCreateInput 一致：四字段 trim 后 create；headers / bodyParams 缺省（core 落 {}）。
                            const created = await Services.get('providers').providers.create({protocol: values.protocol, baseUrl: values.baseUrl.trim(), displayName: values.displayName.trim(), apiKey: values.apiKey.trim()});
                            if (!created.ok) {
                                showToast(ToastMessage.toast(coreT({key: 'ui.common.create_failed'}), created.error), {kind: 'error'});
                                return;
                            }
                            showToast(coreT({key: 'ui.provider.create_done', params: {name: created.value.displayName}}), {kind: 'success'});
                            navigation.replace('ProviderDetail', {providerId: created.value.id});
                        } catch (err) {
                            showToast(ToastMessage.toast(coreT({key: 'ui.common.create_failed'}), err), {kind: 'error'});
                        } finally {
                            setSaving(false);
                        }
                    }}
                    testID="provider-create-submit"
                />
            }
        >
            <ProviderConfigForm mode="draft" value={values} onChange={patch => setValues(prev => ({...prev, ...patch}))} />
        </SettingsPage>
    );
}
