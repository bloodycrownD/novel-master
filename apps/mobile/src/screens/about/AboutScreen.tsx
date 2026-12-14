/**
 * About Novel Master: version, update check, and project links.
 * 页面用 ui/preference-row 的行拼成；「自动检查更新」是读一次、改了即存的偏好，经 usePreferenceSource 供值。
 */
import React, {useCallback, useEffect, useState} from 'react';
import {Linking, Text, View} from 'react-native';
import {Result} from '@novel-master/core/common';
import {useToast} from '@/ui/toast/toast-context';
import {LineIcon} from '@/ui/icons/line-icons';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceLinkRow} from '@/ui/preference-row/PreferenceLinkRow';
import {PreferenceRow} from '@/ui/preference-row/PreferenceRow';
import {PreferenceSwitchRow} from '@/ui/preference-row/PreferenceSwitchRow';
import {usePreferenceSource} from '@/lib/hooks/preference/usePreferenceSource';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/lib/utils/i18n/core';
import {Container} from '@/lib/container';
import {AppConfirm} from '@/lib/app-confirm';
import type {UpdateCheckData} from '@novel-master/core/common';
import {useTheme} from '@/ui/theme/ThemeContext';
import {aboutStyles as styles} from '@/styles/screens/about/AboutScreen.styles';

function showUpdateAlert(data: UpdateCheckData, onLater: () => void): void {
    const openSuffix = coreT({key: "ui.update.open_releases_suffix"});
    let message: string;
    if (data.releaseNotesExcerpt) {
        message = `v${data.remoteVersion}\n\n${data.releaseNotesExcerpt}\n\n${openSuffix}`;
    } else {
        message = `v${data.remoteVersion}\n\n${openSuffix}`;
    }

    void AppConfirm.confirm({title: coreT({key: "ui.update.available_title"}), message, cancel: {label: coreT({key: "ui.common.cancel"})}, middle: {label: coreT({key: "ui.update.later"})}, confirm: {label: coreT({key: "ui.update.go_download"})}}).then(picked => {
        if (picked === 'middle') {
            onLater();
            return;
        }
        if (picked === 'confirm') {
            void Linking.openURL(data.releaseUrl);
        }
    });
}

export function AboutScreen() {
    const {tokens} = useTheme();
    const {showToast} = useToast();
    const app = Container.get('updates').app;
    const [lastStatus, setLastStatus] = useState<string | undefined>();
    const [lastRemote, setLastRemote] = useState<string | undefined>();
    const [checking, setChecking] = useState(false);

    // read / write 用 useCallback 稳住引用：usePreferenceSource 以它们为依赖，每次渲染换函数会反复重读。
    const readAutoCheck = useCallback(async () => Result.ok((await Container.get('updates').readAboutState()).autoCheck), []);
    const writeAutoCheck = useCallback((next: boolean) => Container.get('updates').setAutoCheck(next), []);
    const autoCheck = usePreferenceSource(readAutoCheck, writeAutoCheck).preference;

    const refresh = useCallback(async () => {
        // 读偏好失败按「无记录」呈现（错误通道迁移四期：reader 走 Result），
        // 与旧异常通道 `void refresh()` 丢弃 rejection 的可见结果一致。
        const {lastStatus: status, lastRemote: remote} = await Container.get('updates').readAboutState();
        setLastStatus(status);
        setLastRemote(remote);
    }, []);

    useEffect(() => {
        void refresh();
    }, [refresh]);

    const runManualCheck = useCallback(async () => {
        setChecking(true);
        try {
            const checked = await Container.get('updates').check.check();
            // 已知失败（版本比较非法）沿 Result.err 收口，口径对齐下方 catch
            // （错误通道迁移六期）；网络等未知异常仍走 reject。
            if (!checked.ok) {
                await Container.get('updates').persistFailed();
                setLastStatus('error');
                showToast(ToastMessage.toast(coreT({key: "ui.common.check_failed"}), checked.error), {kind: 'error'});
                return;
            }
            const data = checked.value;
            await Container.get('updates').persistResult(data);
            setLastStatus(data.status === 'update-available' ? 'available' : 'up-to-date');
            setLastRemote(data.remoteVersion);
            if (data.status === 'up-to-date') {
                showToast(coreT({key: "ui.update.up_to_date"}));
                return;
            }
            showUpdateAlert(data, () => {
                void Container.get('updates').dismiss(data.remoteVersion);
            });
        } catch (err) {
            await Container.get('updates').persistFailed();
            setLastStatus('error');
            showToast(ToastMessage.toast(coreT({key: "ui.common.check_failed"}), err), {kind: 'error'});
        } finally {
            setChecking(false);
        }
    }, [showToast]);

    const openLink = useCallback(
        (url: string) => {
            void Linking.openURL(url).catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.open_link_failed"}), err), {kind: 'error'}));
        },
        [showToast],
    );

    let statusLabel = '—';
    if (checking) statusLabel = coreT({key: "ui.update.checking"});
    else if (lastStatus === 'up-to-date') statusLabel = coreT({key: "ui.update.up_to_date"});
    else if (lastStatus === 'available' && lastRemote) statusLabel = coreT({key: "ui.update.new_version_line", params: {version: lastRemote}});
    else if (lastStatus === 'error') statusLabel = coreT({key: "ui.update.last_check_failed"});

    return (
        <SettingsPage testID="about">
            <View style={styles.header}>
                <View style={styles.logoBox}>
                    <LineIcon name="book" size={32} color={tokens.primary} />
                </View>
                <Text style={styles.title}>Novel Master</Text>
                <Text style={styles.version}>{coreT({key: "ui.about.version", params: {version: app.version}})}</Text>
            </View>

            <PreferenceGroup testID="about-update" title={coreT({key: "ui.update.section"})}>
                <PreferenceSwitchRow testID="about-auto-check" accessibilityLabel={coreT({key: "ui.update.auto_check"})} icon="refresh" title={coreT({key: "ui.update.auto_check"})} preference={autoCheck} />
                <PreferenceRow testID="about-check-now" accessibilityLabel={coreT({key: "ui.update.check_now"})} icon="cloud-download" title={coreT({key: "ui.update.check_now"})} value={statusLabel} disabled={checking} onPress={() => { if (!checking) void runManualCheck(); }} />
            </PreferenceGroup>

            <PreferenceGroup testID="about-links" title={coreT({key: "ui.about.links_section"})}>
                <PreferenceLinkRow testID="about-repo" accessibilityLabel={coreT({key: "ui.about.github_repo"})} icon="code" title={coreT({key: "ui.about.github_repo"})} onPress={() => openLink(app.links.repo)} />
                <PreferenceLinkRow testID="about-releases" accessibilityLabel={coreT({key: "ui.about.releases"})} icon="package" title={coreT({key: "ui.about.releases"})} onPress={() => openLink(app.links.releases)} />
                <PreferenceLinkRow testID="about-license" accessibilityLabel={coreT({key: "ui.about.license"})} icon="doc" title={coreT({key: "ui.about.license"})} onPress={() => openLink(app.links.license)} />
            </PreferenceGroup>
        </SettingsPage>
    );
}
