/**
 * 云存储配置表单：Endpoint、Bucket、AK/SK、路径前缀与测试连接。
 * 行组件 commit 模式（2026-12-04 去「保存」按钮改「改了就存」）：每行弹窗确认即
 * 整份 config.set 落盘（写入 API 收整份配置，单字段提交 = 合并当拍草稿后整体写），
 * 失败 toast 原因、乐观值回滚；密钥留空 = 沿用已存密钥，未存过密钥时其余字段的
 * 提交被「密钥必填」拦下（跨字段约束，见各 onCommit）。「测试连接」吃当前草稿、不落盘。
 */
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Services} from '@/lib/service/registry';
import type {CloudSyncConfigInput} from '@/lib/service/service-set.port';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceRow} from '@/ui/preference-row/PreferenceRow';
import {PreferenceSwitchRow} from '@/ui/preference-row/PreferenceSwitchRow';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';
import {ListStateView} from '@/ui/list-card/ListStateView';
import type {CommitPreference} from '@/lib/logic/preference/preference-value';
import {useToast} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {Result} from '@novel-master/core/common';
import {coreT} from '@/lib/utils/i18n/core';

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
    const [testing, setTesting] = useState(false);
    const [secretKeySet, setSecretKeySet] = useState(false);
    // 默认路径前缀是云同步域的常量：惰性初始化，组件模块加载时不碰注册表。
    const [form, setForm] = useState<FormState>(() => ({
        endpoint: '',
        bucket: '',
        region: '',
        pathPrefix: Services.get('cloudSync').config.defaultPathPrefix,
        accessKeyId: '',
        secretAccessKey: '',
        forcePathStyle: false,
        deviceLabel: '',
    }));
    // 异步提交回调读当拍表单/密钥状态的镜像：排队中的第二次提交必须看到第一次已并入的字段。
    const formRef = useRef(form);
    formRef.current = form;
    const secretKeySetRef = useRef(secretKeySet);
    secretKeySetRef.current = secretKeySet;

    const load = useCallback(async () => {
        setLoading(true);
        const config = await Services.get('cloudSync').config.get();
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

    const toInput = (source: FormState): CloudSyncConfigInput => ({
        endpoint: source.endpoint,
        bucket: source.bucket,
        region: source.region,
        pathPrefix: source.pathPrefix,
        accessKeyId: source.accessKeyId,
        secretAccessKey: source.secretAccessKey,
        forcePathStyle: source.forcePathStyle,
        deviceLabel: source.deviceLabel.trim() || undefined,
    });

    const handleTest = async () => {
        if (testing) {
            return;
        }
        setTesting(true);
        try {
            const input = toInput(formRef.current);
            // 密钥行落库后明文即清空（留空 = 沿用已存密钥）：测试连接吃同一兜底。
            if (!input.secretAccessKey?.trim() && secretKeySetRef.current) {
                const existing = await Services.get('cloudSync').config.readSecretKey();
                if (existing) {
                    input.secretAccessKey = existing;
                }
            }
            const tested = await Services.get('cloudSync').testConnection(input);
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

    /**
     * 字段级提交（行组件 commit 模式）：合并当拍草稿 → 整份 config.set。密钥行
     * 落库后表单保留提交值（行内掩码显示、父级追上清乐观值）；其它字段提交时
     * 表单密钥非空直接随整份写入，为空（未在本页提交过）才走 readSecretKey 兜底；
     * 从未存过密钥时任何字段的提交都被「密钥必填」拦下（跨字段约束）。
     */
    // nm-style: keep-local — 提交生命周期（密钥兜底分支 + Result 包装）独立成函数；内联进 commitPref 的 onCommit 会把字段接线与落库编排搅在一起
    const commitField = async <K extends keyof FormState>(key: K, next: FormState[K]): Promise<Result<void, Error>> => {
        const input = toInput({...formRef.current, [key]: next});
        if (!input.secretAccessKey?.trim() && !secretKeySetRef.current) {
            return Result.err(new Error(coreT({key: "ui.cloud_sync.secret_required"})));
        }
        try {
            if (!input.secretAccessKey?.trim()) {
                const existing = await Services.get('cloudSync').config.readSecretKey();
                if (!existing) {
                    return Result.err(new Error(coreT({key: "ui.cloud_sync.secret_required"})));
                }
                input.secretAccessKey = existing;
            }
            const saved = await Services.get('cloudSync').config.set(input);
            if (!saved.ok) {
                return Result.err(saved.error);
            }
        } catch (error) {
            return Result.err(error instanceof Error ? error : new Error(String(error)));
        }
        setForm(prev => ({...prev, [key]: next}));
        setSecretKeySet(true);
        return Result.ok(undefined);
    };

    // 行组件 commit 模式的字段接线（value 是已落库值，弹窗确认即 set）。
    const commitPref = <K extends keyof FormState>(key: K): CommitPreference<FormState[K]> => ({mode: 'commit', value: form[key], onCommit: next => commitField(key, next)});

    if (loading) {
        return (
            <SettingsPage testID="cloud-sync-config">
                <ListStateView kind="loading" testID="cloud-sync-config-loading" />
            </SettingsPage>
        );
    }

    return (
        <SettingsPage testID="cloud-sync-config">
            <PreferenceGroup title={coreT({key: "ui.cloud_sync.s3_section"})}>
                <PreferenceTextRow testID="cloud-sync-config-endpoint" accessibilityLabel="Endpoint" title="Endpoint" preference={commitPref('endpoint')} placeholder="https://s3.example.com" autoCapitalize="none" autoCorrect={false} />
                <PreferenceTextRow testID="cloud-sync-config-bucket" accessibilityLabel="Bucket" title="Bucket" preference={commitPref('bucket')} autoCapitalize="none" autoCorrect={false} />
                <PreferenceTextRow testID="cloud-sync-config-region" accessibilityLabel={coreT({key: "ui.cloud_sync.region_label"})} title={coreT({key: "ui.cloud_sync.region_label"})} preference={commitPref('region')} autoCapitalize="none" autoCorrect={false} />
                <PreferenceTextRow testID="cloud-sync-config-prefix" accessibilityLabel={coreT({key: "ui.cloud_sync.prefix_label"})} title={coreT({key: "ui.cloud_sync.prefix_label"})} preference={commitPref('pathPrefix')} autoCapitalize="none" autoCorrect={false} />
                <PreferenceSwitchRow testID="cloud-sync-config-path-style" accessibilityLabel="Path style" title="Path style" preference={commitPref('forcePathStyle')} />
            </PreferenceGroup>

            <PreferenceGroup title={coreT({key: "ui.cloud_sync.credentials_section"})}>
                <PreferenceTextRow testID="cloud-sync-config-access-key" accessibilityLabel="Access Key ID" title="Access Key ID" preference={commitPref('accessKeyId')} autoCapitalize="none" autoCorrect={false} />
                <PreferenceTextRow testID="cloud-sync-config-secret-key" accessibilityLabel="Secret Access Key" title="Secret Access Key" preference={commitPref('secretAccessKey')} placeholder={secretKeySet ? coreT({key: "ui.cloud_sync.secret_placeholder"}) : undefined} secure autoCapitalize="none" autoCorrect={false} />
                <PreferenceTextRow testID="cloud-sync-config-device-label" accessibilityLabel={coreT({key: "ui.cloud_sync.device_label"})} title={coreT({key: "ui.cloud_sync.device_label"})} preference={commitPref('deviceLabel')} placeholder={coreT({key: "ui.cloud_sync.device_hint"})} />
                <PreferenceRow testID="cloud-sync-config-test" accessibilityLabel={coreT({key: "ui.cloud_sync.test_connection"})} icon="plug" title={testing ? coreT({key: "ui.cloud_sync.testing"}) : coreT({key: "ui.cloud_sync.test_connection"})} disabled={testing} onPress={() => { handleTest().catch(() => undefined); }} />
            </PreferenceGroup>
        </SettingsPage>
    );
}
