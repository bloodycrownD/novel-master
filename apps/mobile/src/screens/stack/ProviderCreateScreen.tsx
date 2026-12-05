/**
 * 新建自定义服务商 + SKSP api key（§14 M6）：草稿表单，点底部「新建」一起提交。
 */
import React, {useState} from 'react';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {ProviderForm, ProviderFormMapper, EMPTY_PROVIDER_FORM, type ProviderFormValues} from '@/components/provider/ProviderForm';
import {useToast} from '@/shell/providers/ToastHost';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/i18n/core';
import {Services} from '@/lib/service/services';
import type {RootStackParamList} from '@/navigation/types';
import {SettingsFooter} from '@/ui/preference-row/SettingsFooter';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';

type Nav = NativeStackNavigationProp<RootStackParamList>;

export function ProviderCreateScreen() {
    const {showToast} = useToast();
    const navigation = useNavigation<Nav>();
    const [values, setValues] = useState<ProviderFormValues>(EMPTY_PROVIDER_FORM);
    const [saving, setSaving] = useState(false);

    return (
        <SettingsPage
            testID="provider-create"
            footer={
                <SettingsFooter
                    label={coreT({key: "ui.common.create"})}
                    loading={saving}
                    disabled={!(values.displayName.trim() && values.baseUrl.trim() && values.apiKey.trim())}
                    onPress={async () => {
                        setSaving(true);
                        try {
                            const input = ProviderFormMapper.toCreateInput(values);
                            const created = await Services.get().providers.providers.create(input);
                            if (!created.ok) {
                                showToast(ToastMessage.toast(coreT({key: "ui.common.create_failed"}), created.error), {kind: 'error'});
                                return;
                            }
                            showToast(coreT({key: "ui.provider.create_done", params: {name: created.value.displayName}}), {kind: 'success'});
                            navigation.replace('ProviderDetail', {providerId: created.value.id});
                        } catch (err) {
                            showToast(ToastMessage.toast(coreT({key: "ui.common.create_failed"}), err), {kind: 'error'});
                        } finally {
                            setSaving(false);
                        }
                    }}
                    testID="provider-create-submit"
                />
            }
        >
            <ProviderForm mode="create" values={values} onChange={patch => setValues(prev => ({...prev, ...patch}))} />
        </SettingsPage>
    );
}
