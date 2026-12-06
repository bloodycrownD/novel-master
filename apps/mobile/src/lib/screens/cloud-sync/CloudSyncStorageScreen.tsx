/**
 * 云端存储设置：同步状态展示、云存储配置入口与云端拉取/推送操作。
 * 由 StorageConfigScreen 原「云同步」区整体迁移而来，状态与交互逻辑随迁。
 */
import React, {useCallback, useEffect, useState} from 'react';
import {useFocusEffect, useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {PreferenceMetricCard} from '@/ui/preference-row/PreferenceMetricCard';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceLinkRow} from '@/ui/preference-row/PreferenceLinkRow';
import {PreferenceRow} from '@/ui/preference-row/PreferenceRow';
import {coreT} from '@/i18n/core';
import {Services} from '@/lib/service/services';
import {agentActivity} from '@/lib/manager/agent-activity';
import {AppConfirm} from '@/lib/app-confirm';
import type {RootStackParamList} from '@/lib/hooks/common/types';

type Nav = NativeStackNavigationProp<RootStackParamList>;

export function CloudSyncStorageScreen() {
    const navigation = useNavigation<Nav>();
    const [cloudRemoteRev, setCloudRemoteRev] = useState<number | null>(null);
    const [cloudLastSyncedRev, setCloudLastSyncedRev] = useState<number | null>(null);
    const [cloudSuggestPull, setCloudSuggestPull] = useState(false);
    const [cloudConfigured, setCloudConfigured] = useState(false);
    const [cloudLastPullAt, setCloudLastPullAt] = useState<string | undefined>();
    const [cloudLastPushAt, setCloudLastPushAt] = useState<string | undefined>();
    const [cloudLastPullResult, setCloudLastPullResult] = useState<string | undefined>();
    const [cloudLastPushResult, setCloudLastPushResult] = useState<string | undefined>();
    const [agentActive, setAgentActive] = useState(false);
    const [statusLoading, setStatusLoading] = useState(true);

    const refreshCloudSyncStatus = useCallback(async () => {
        setStatusLoading(true);
        try {
            const status = await Services.get().cloudSync.getStatusView();
            const view = status.ok ? status.value : {configured: false, deviceId: '', lastSyncedRev: 0, remoteRev: 0, suggestPull: false};
            setCloudConfigured(view.configured);
            setCloudRemoteRev(view.remoteRev);
            setCloudLastSyncedRev(view.lastSyncedRev);
            setCloudSuggestPull(view.suggestPull);
            setCloudLastPullAt(view.lastPullAt);
            setCloudLastPushAt(view.lastPushAt);
            setCloudLastPullResult(view.lastPullResult);
            setCloudLastPushResult(view.lastPushResult);
        } catch {
            setCloudConfigured(false);
            setCloudRemoteRev(null);
            setCloudLastSyncedRev(null);
            setCloudSuggestPull(false);
            setCloudLastPullAt(undefined);
            setCloudLastPushAt(undefined);
            setCloudLastPullResult(undefined);
            setCloudLastPushResult(undefined);
        } finally {
            setStatusLoading(false);
        }
    }, []);

    const formatSyncTime = (iso?: string): string => {
        if (!iso) {
            return '—';
        }
        const date = new Date(iso);
        if (Number.isNaN(date.getTime())) {
            return '—';
        }
        return date.toLocaleString();
    };

    const syncControlsDisabled = agentActive;

    const formatSyncResultLabel = (result?: string): string | undefined => {
        if (result === 'success') {
            return coreT({key: "ui.cloud_sync.result_ok"});
        }
        if (result === 'already_up_to_date') {
            return coreT({key: "ui.cloud_sync.up_to_date"});
        }
        if (result === 'error') {
            return coreT({key: "ui.cloud_sync.result_fail"});
        }
        return result?.trim() ? result : undefined;
    };

    const syncControlValue = (lastAt?: string, lastResult?: string): string => {
        if (agentActive) {
            return coreT({key: "ui.cloud_sync.agent_busy_value"});
        }
        if (lastAt) {
            const resultLabel = formatSyncResultLabel(lastResult);
            const time = formatSyncTime(lastAt);
            return resultLabel != null ? `${resultLabel} · ${time}` : coreT({key: "ui.cloud_sync.last_time", params: {time}});
        }
        return coreT({key: "ui.cloud_sync.manual_sync"});
    };

    const syncStatusContent = (): {
        message?: string;
        metrics?: Array<{
            label: string;
            value: string;
            tone?: 'default' | 'warning' | 'success';
        }>;
    } => {
        if (statusLoading) {
            return {message: coreT({key: "ui.common.loading"})};
        }
        if (!cloudConfigured) {
            return {message: coreT({key: "ui.cloud_sync.not_configured_msg"})};
        }
        if (cloudRemoteRev == null || cloudLastSyncedRev == null) {
            return {message: coreT({key: "ui.cloud_sync.status_unreadable"})};
        }
        const aligned = cloudRemoteRev === cloudLastSyncedRev;
        return {
            metrics: [
                {label: coreT({key: "ui.cloud_sync.rev_cloud"}), value: String(cloudRemoteRev)},
                {
                    label: coreT({key: "ui.cloud_sync.rev_local"}),
                    value: String(cloudLastSyncedRev),
                    tone: aligned ? 'success' : 'warning',
                },
            ],
        };
    };

    const syncStatusNotice = (): string | undefined => {
        if (statusLoading || !cloudConfigured) {
            return undefined;
        }
        if (agentActive) {
            return coreT({key: "ui.cloud_sync.agent_active_note"});
        }
        if (cloudSuggestPull) {
            return coreT({key: "ui.cloud_sync.cloud_newer_hint"});
        }
        if (cloudRemoteRev != null && cloudLastSyncedRev != null && cloudRemoteRev === cloudLastSyncedRev) {
            return coreT({key: "ui.cloud_sync.local_status"});
        }
        return undefined;
    };

    const runPull = useCallback(() => {
        if (syncControlsDisabled) {
            return;
        }
        void AppConfirm.confirm({title: coreT({key: "ui.cloud_sync.pull_title"}), message: coreT({key: "ui.cloud_sync.pull_confirm_msg"}), cancel: {label: coreT({key: "ui.common.cancel"})}, confirm: {label: coreT({key: "ui.cloud_sync.pull_action"})}}).then(picked => {
            if (picked !== 'confirm') {
                return;
            }
            navigation.navigate('CloudSyncProgress', {op: 'pull'});
        });
    }, [syncControlsDisabled, navigation]);

    const runPush = useCallback(() => {
        if (syncControlsDisabled) {
            return;
        }
        navigation.navigate('CloudSyncProgress', {op: 'push'});
    }, [syncControlsDisabled, navigation]);

    useEffect(() => {
        setAgentActive(agentActivity.isActive());
        return agentActivity.subscribe(setAgentActive);
    }, []);

    const onScreenFocus = useCallback(() => {
        refreshCloudSyncStatus().catch(() => undefined);
    }, [refreshCloudSyncStatus]);
    useFocusEffect(onScreenFocus);

    const syncStatus = syncStatusContent();

    return (
        <SettingsPage testID="cloud-sync-storage">
            <PreferenceMetricCard
                title={coreT({key: "ui.cloud_sync.sync_status"})}
                hint={coreT({key: "ui.cloud_sync.status_desc"})}
                message={syncStatus.message}
                metrics={syncStatus.metrics}
                notice={syncStatusNotice()}
                noticeTone={agentActive || cloudSuggestPull ? 'warning' : 'muted'}
            />
            <PreferenceGroup>
                <PreferenceLinkRow testID="cloud-sync-config-entry" accessibilityLabel={coreT({key: "ui.nav.cloud_storage"})} icon="cloud" title={coreT({key: "ui.nav.cloud_storage"})} value={cloudConfigured ? coreT({key: "ui.cloud_sync.configured"}) : coreT({key: "ui.cloud_sync.not_configured"})} onPress={() => navigation.navigate('CloudSyncConfig')} />
                <PreferenceRow testID="cloud-sync-pull" accessibilityLabel={coreT({key: "ui.cloud_sync.pull_title"})} icon="download" title={coreT({key: "ui.cloud_sync.pull_title"})} value={syncControlValue(cloudLastPullAt, cloudLastPullResult)} onPress={runPull} />
                <PreferenceRow testID="cloud-sync-push" accessibilityLabel={coreT({key: "ui.cloud_sync.push_title"})} icon="upload" title={coreT({key: "ui.cloud_sync.push_title"})} value={syncControlValue(cloudLastPushAt, cloudLastPushResult)} onPress={runPush} />
            </PreferenceGroup>
        </SettingsPage>
    );
}
