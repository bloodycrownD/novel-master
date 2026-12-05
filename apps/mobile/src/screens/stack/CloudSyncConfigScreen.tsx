/**
 * 云存储配置表单：Endpoint、Bucket、AK/SK、路径前缀与测试连接。
 * 草稿模式：密钥必填校验与「测试连接」都吃整份表单，底部「保存配置」一次提交。
 */
import React, {useCallback, useEffect, useState} from 'react';
import {Services} from '@/lib/service/services';
import type {CloudSyncConfigInput} from '@/lib/service/service-set.port';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {SettingsFooter} from '@/ui/preference-row/SettingsFooter';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceRow} from '@/ui/preference-row/PreferenceRow';
import {PreferenceSwitchRow} from '@/ui/preference-row/PreferenceSwitchRow';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';
import {ListStateView} from '@/ui/list-card/ListStateView';
import type {DraftPreference} from '@/ui/preference-row/preference-value';
import {useToast} from '@/shell/providers/ToastHost';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/i18n/core';

type FormState = {
    endpoint: string;
    bucket: string;
    region: string;
    pathPrefix: string;
    accessKeyId: string;
    secretAccessKey: string;
    forcePathStyle: boolean;
    deviceLabel: string;
};

export function CloudSyncConfigScreen() {
    const {showToast} = useToast();
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [testing, setTesting] = useState(false);
    const [secretKeySet, setSecretKeySet] = useState(false);
    // 默认路径前缀是云同步域的常量：惰性初始化，组件模块加载时不碰注册表。
    const [form, setForm] = useState<FormState>(() => ({
        endpoint: '',
        bucket: '',
        region: '',
        pathPrefix: Services.get().cloudSync.config.defaultPathPrefix,
        accessKeyId: '',
        secretAccessKey: '',
        forcePathStyle: false,
        deviceLabel: '',
    }));

    const load = useCallback(async () => {
        setLoading(true);
        const config = await Services.get().cloudSync.config.get();
        if (config.ok) {
            setSecretKeySet(config.value.secretKeySet);
            setForm({
                endpoint: config.value.endpoint,
                bucket: config.value.bucket,
                region: config.value.region,
                // store 装载时已把缺失前缀归一成默认值（set 写入也保证非空）。
                pathPrefix: config.value.pathPrefix,
                accessKeyId: config.value.accessKeyId,
                secretAccessKey: '',
                forcePathStyle: config.value.forcePathStyle,
                deviceLabel: config.value.deviceLabel ?? '',
            });
        } else {
            showToast(ToastMessage.toast(coreT({key: "ui.cloud_sync.load_config_failed"}), config.error), {kind: 'error'});
        }
        setLoading(false);
    }, [showToast]);

    useEffect(() => {
        load().catch(() => undefined);
    }, [load]);

    const toInput = (): CloudSyncConfigInput => ({
        endpoint: form.endpoint,
        bucket: form.bucket,
        region: form.region,
        pathPrefix: form.pathPrefix,
        accessKeyId: form.accessKeyId,
        secretAccessKey: form.secretAccessKey,
        forcePathStyle: form.forcePathStyle,
        deviceLabel: form.deviceLabel.trim() || undefined,
    });

    const handleTest = async () => {
        if (testing || saving) {
            return;
        }
        setTesting(true);
        try {
            const tested = await Services.get().cloudSync.testConnection(toInput());
            if (!tested.ok) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.connect_failed"}), tested.error), {kind: 'error'});
                return;
            }
            showToast(coreT({key: "ui.cloud_sync.connected_done"}), {kind: 'success'});
        } catch (error) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.connect_failed"}), error), {kind: 'error'});
        } finally {
            setTesting(false);
        }
    };

    const handleSave = async () => {
        if (saving || testing) {
            return;
        }
        if (!form.secretAccessKey.trim() && !secretKeySet) {
            showToast(coreT({key: "ui.cloud_sync.secret_required"}), {kind: 'error'});
            return;
        }
        setSaving(true);
        try {
            const input = toInput();
            if (!input.secretAccessKey?.trim() && secretKeySet) {
                const existing = await Services.get().cloudSync.config.readSecretKey();
                if (!existing) {
                    showToast(coreT({key: "ui.cloud_sync.secret_required"}), {kind: 'error'});
                    return;
                }
                input.secretAccessKey = existing;
            }
            const saved = await Services.get().cloudSync.config.set(input);
            if (!saved.ok) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.save_failed"}), saved.error), {kind: 'error'});
                return;
            }
            setSecretKeySet(true);
                setForm(prev => ({...prev, secretAccessKey: ''}));
            showToast(coreT({key: "ui.cloud_sync.config_saved"}), {kind: 'success'});
        } catch (error) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.save_failed"}), error), {kind: 'error'});
        } finally {
            setSaving(false);
        }
    };

    if (loading) {
        return (
            <SettingsPage testID="cloud-sync-config">
                <ListStateView kind="loading" testID="cloud-sync-config-loading" />
            </SettingsPage>
        );
    }

    // 行只写页面草稿；落盘统一走底部「保存配置」。
    const draft = <K extends keyof FormState>(key: K): DraftPreference<FormState[K]> => ({mode: 'draft', value: form[key], onChange: next => setForm(prev => ({...prev, [key]: next}))});

    return (
        <SettingsPage testID="cloud-sync-config" footer={<SettingsFooter label={coreT({key: "ui.cloud_sync.save_config"})} loading={saving} disabled={testing} testID="cloud-sync-config-save" onPress={() => { handleSave().catch(() => undefined); }} />}>
            <PreferenceGroup title={coreT({key: "ui.cloud_sync.s3_section"})}>
                <PreferenceTextRow testID="cloud-sync-config-endpoint" accessibilityLabel="Endpoint" title="Endpoint" help={coreT({key: "ui.cloud_sync.endpoint_hint"})} preference={draft('endpoint')} placeholder="https://s3.example.com" autoCapitalize="none" autoCorrect={false} />
                <PreferenceTextRow testID="cloud-sync-config-bucket" accessibilityLabel="Bucket" title="Bucket" preference={draft('bucket')} autoCapitalize="none" autoCorrect={false} />
                <PreferenceTextRow testID="cloud-sync-config-region" accessibilityLabel={coreT({key: "ui.cloud_sync.region_label"})} title={coreT({key: "ui.cloud_sync.region_label"})} help={coreT({key: "ui.cloud_sync.minio_optional_hint"})} preference={draft('region')} autoCapitalize="none" autoCorrect={false} />
                <PreferenceTextRow testID="cloud-sync-config-prefix" accessibilityLabel={coreT({key: "ui.cloud_sync.prefix_label"})} title={coreT({key: "ui.cloud_sync.prefix_label"})} help={coreT({key: "ui.cloud_sync.prefix_hint"})} preference={draft('pathPrefix')} autoCapitalize="none" autoCorrect={false} />
                <PreferenceSwitchRow testID="cloud-sync-config-path-style" accessibilityLabel="Path style" title="Path style" help={coreT({key: "ui.cloud_sync.path_style_hint"})} preference={draft('forcePathStyle')} />
            </PreferenceGroup>

            <PreferenceGroup title={coreT({key: "ui.cloud_sync.credentials_section"})} hint={coreT({key: "ui.cloud_sync.test_note"})}>
                <PreferenceTextRow testID="cloud-sync-config-access-key" accessibilityLabel="Access Key ID" title="Access Key ID" preference={draft('accessKeyId')} autoCapitalize="none" autoCorrect={false} />
                <PreferenceTextRow testID="cloud-sync-config-secret-key" accessibilityLabel="Secret Access Key" title="Secret Access Key" help={secretKeySet ? coreT({key: "ui.cloud_sync.secret_saved_hint"}) : coreT({key: "ui.cloud_sync.secret_create_hint"})} preference={draft('secretAccessKey')} placeholder={secretKeySet ? coreT({key: "ui.cloud_sync.secret_placeholder"}) : undefined} secure autoCapitalize="none" autoCorrect={false} />
                <PreferenceTextRow testID="cloud-sync-config-device-label" accessibilityLabel={coreT({key: "ui.cloud_sync.device_label"})} title={coreT({key: "ui.cloud_sync.device_label"})} preference={draft('deviceLabel')} placeholder={coreT({key: "ui.cloud_sync.device_hint"})} />
                <PreferenceRow testID="cloud-sync-config-test" accessibilityLabel={coreT({key: "ui.cloud_sync.test_connection"})} icon="plug" title={testing ? coreT({key: "ui.cloud_sync.testing"}) : coreT({key: "ui.cloud_sync.test_connection"})} disabled={testing || saving} onPress={() => { handleTest().catch(() => undefined); }} />
            </PreferenceGroup>
        </SettingsPage>
    );
}
