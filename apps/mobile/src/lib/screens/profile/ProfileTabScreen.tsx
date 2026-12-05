/**
 * Profile tab: 按领域分卡的设置入口。跳转行进栈内页面，当前模型 / 智能体走弹层选择，
 * 明暗模式、主题色、富文本消息、消息通知、通知权限在这里直接可改（点了就生效）。
 */
import React, {useCallback, useState} from 'react';
import {Platform, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useFocusEffect, useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {AgentPickerModal} from '@/lib/components/agents/AgentPickerModal';
import {ModelPickerModal} from '@/lib/components/provider/ModelPickerModal';
import {AppHeader} from '@/lib/components/chrome/AppHeader';
import {useDismissOverlaysOnBlur} from '@/lib/hooks/common/useDismissOverlaysOnBlur';
import {Services} from '@/lib/service/services';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {MainTabBarMetrics} from '@/ui/main-tab-bar-metrics';
import {Result} from '@novel-master/core/errors';
import {useTheme} from '@/ui/theme/ThemeContext';
import type {ThemeMode} from '@/ui/theme/tokens';
import {coreT} from '@/i18n/core';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceLinkRow} from '@/ui/preference-row/PreferenceLinkRow';
import {PreferenceRow} from '@/ui/preference-row/PreferenceRow';
import {PreferenceSegmentRow} from '@/ui/preference-row/PreferenceSegmentRow';
import {PreferenceStepperRow} from '@/ui/preference-row/PreferenceStepperRow';
import {PreferenceSwitchRow} from '@/ui/preference-row/PreferenceSwitchRow';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {usePreferenceSource} from '@/ui/preference-row/usePreferenceSource';
import type {CommitPreference, PreferenceOption} from '@/ui/preference-row/preference-value';
import {useToast} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';

type Nav = NativeStackNavigationProp<RootStackParamList>;

// 版本保留上限步进器的控件上界（纯防误操作边界；清理侧不设上限，读侧回落由 core 口径负责）。
const RETENTION_LIMIT_MAX = 200;

// 明暗分段两档：value 跟手选值（manualMode）而非仲裁后的 mode，跟随系统时控件整体禁用（明暗由系统决定）。
const THEME_MODE_OPTIONS: PreferenceOption<ThemeMode>[] = [
    {value: 'light', label: coreT({key: "ui.chat_config.theme_light"})},
    {value: 'dark', label: coreT({key: "ui.chat_config.theme_dark"})},
];

export function ProfileTabScreen() {
    const {seedColor, manualMode, followSystem, setFollowSystem, setMode} = useTheme();
    const {showToast} = useToast();
    const insets = useSafeAreaInsets();
    const navigation = useNavigation<Nav>();
    const [modelLabel, setModelLabel] = useState('—');
    const [agentLabel, setAgentLabel] = useState('—');
    const [modelPickerVisible, setModelPickerVisible] = useState(false);
    const [agentPickerVisible, setAgentPickerVisible] = useState(false);
    // 「通知权限」行三态：checking 兼作首帧占位与手动申请中的防重入标记。
    const [notificationPermission, setNotificationPermission] = useState<'authorized' | 'denied' | 'checking'>('checking');

    const {value: richText, reload: reloadRichText, preference: richTextPreference} = usePreferenceSource(
        useCallback(async () => Result.ok(await Services.get().chatConfig.richText.read()), []),
        useCallback(async next => {
            const saved = await Services.get().chatConfig.richText.write(next);
            return saved.ok ? Result.ok(undefined) : Result.err(saved.error instanceof Error ? saved.error : new Error(String(saved.error)));
        }, []),
    );
    const {value: notifications, reload: reloadNotifications, preference: notificationPreference} = usePreferenceSource(
        useCallback(async () => Result.ok(await Services.get().chatConfig.notifications.read()), []),
        useCallback(async next => {
            const saved = await Services.get().chatConfig.notifications.write(next);
            if (!saved.ok) {
                return Result.err(saved.error instanceof Error ? saved.error : new Error(String(saved.error)));
            }
            // 存储已持久化，通知模块的进程级副作用失败只 toast 不回滚
            //（不易回滚，下次启动按存储态收敛）。
            Services.get().notifications.setResidentEnabled(next).catch(cause => {
                showToast(ToastMessage.toast(coreT({key: "ui.chat_config.keepalive_toggle_failed"}), cause), {kind: 'error'});
            });
            if (next) {
                // 关→开：权限申请前移到开关切换（拒绝过一次后不再自动弹）。
                Services.get().notifications.ensurePermission().catch(cause => {
                    showToast(ToastMessage.toast(coreT({key: "ui.chat_config.permission_request_failed"}), cause), {kind: 'error'});
                });
            }
            return Result.ok(undefined);
        }, [showToast]),
    );
    const {reload: reloadRetentionLimit, preference: retentionPreference} = usePreferenceSource(
        useCallback(async () => Result.ok(await Services.get().chatConfig.versionRetentionLimit.read()), []),
        useCallback(async next => {
            const saved = await Services.get().chatConfig.versionRetentionLimit.write(next);
            return saved.ok ? Result.ok(undefined) : Result.err(saved.error instanceof Error ? saved.error : new Error(String(saved.error)));
        }, []),
    );

    const dismissAllOverlays = useCallback(() => {
        setModelPickerVisible(false);
        setAgentPickerVisible(false);
    }, []);

    useDismissOverlaysOnBlur(dismissAllOverlays);

    const refreshAgentLabel = useCallback(async () => {
        try {
            setAgentLabel(await Services.get().agents.currentDisplayLabel());
        } catch {
            setAgentLabel('—');
        }
    }, []);

    const refreshModelLabel = useCallback(async () => {
        const currentModel = await Services.get().providers.state.getCurrentModelId();
        // 读取失败回退占位（错误通道迁移四期：与焦点 .catch 同款收场）。
        if (!currentModel.ok) {
            setModelLabel('—');
            return;
        }
        const currentId = currentModel.value;
        if (!currentId) {
            setModelLabel('—');
            return;
        }
        try {
            const label = await Services.get().providers.modelLabel(currentId);
            setModelLabel(label.ok ? label.value : currentId);
        } catch {
            setModelLabel(currentId);
        }
    }, []);

    const refreshNotificationPermission = useCallback(async () => {
        // 权限行仅 Android 渲染，非 Android 不查询。
        if (Platform.OS !== 'android') {
            return;
        }
        try {
            setNotificationPermission(await Services.get().notifications.getPermissionStatus());
        } catch {
            // 查询失败按未授权展示：权限行的点击出口始终可用（手动申请路径）。
            setNotificationPermission('denied');
        }
    }, []);

    const onScreenFocus = useCallback(() => {
        refreshModelLabel().catch(() => setModelLabel('—'));
        refreshAgentLabel().catch(() => setAgentLabel('—'));
        reloadRichText();
        reloadNotifications();
        reloadRetentionLimit();
        refreshNotificationPermission().catch(() => undefined);
    }, [refreshModelLabel, refreshAgentLabel, reloadRichText, reloadNotifications, reloadRetentionLimit, refreshNotificationPermission]);
    useFocusEffect(onScreenFocus);

    const navigateTo = (route: keyof RootStackParamList) => {
        const parent = navigation.getParent();
        if (parent) {
            parent.navigate(route as string);
        }
    };

    const handleNotificationPermissionPress = useCallback(() => {
        // 防重入：申请中（checking）不重复发起；已授权（authorized）无需操作。
        if (notificationPermission !== 'denied') {
            return;
        }
        setNotificationPermission('checking');
        // 权限弹窗关闭不触发 navigation focus，回执是状态更新的可靠源。
        const permissionRequest = Services.get().notifications.requestPermissionManually();
        permissionRequest.then(setNotificationPermission).catch(() => setNotificationPermission('denied'));
    }, [notificationPermission]);

    // 明暗模式 / 跟随系统：context 已乐观更新内存值，失败只提示，无本地状态可回滚。
    const themeModePreference: CommitPreference<ThemeMode> = {mode: 'commit', value: manualMode, onCommit: async next => {
        try {
            const saved = await setMode(next);
            return saved.ok ? Result.ok(undefined) : Result.err(saved.error);
        } catch (error) {
            return Result.err(error instanceof Error ? error : new Error(String(error)));
        }
    }};
    const followSystemPreference: CommitPreference<boolean> = {mode: 'commit', value: followSystem, onCommit: async next => {
        try {
            const saved = await setFollowSystem(next);
            return saved.ok ? Result.ok(undefined) : Result.err(saved.error);
        } catch (error) {
            return Result.err(error instanceof Error ? error : new Error(String(error)));
        }
    }};

    // 通知权限三态文案（authorized / denied / 其余 pending）
    let permissionLabel: string;
    switch (notificationPermission) {
        case 'authorized': {
            permissionLabel = coreT({key: "ui.chat_config.perm_granted"});
            break;
        }
        case 'denied': {
            permissionLabel = coreT({key: "ui.chat_config.perm_denied"});
            break;
        }
        default: {
            permissionLabel = coreT({key: "ui.chat_config.perm_pending"});
        }
    }

    return (
        <View style={styles.root}>
            <AppHeader pageKey="profile" />
            <SettingsPage testID="profile" bottomInset={MainTabBarMetrics.bottomClearance(insets.bottom)}>
                <PreferenceGroup>
                    <PreferenceLinkRow testID="profile-file-browser" accessibilityLabel={coreT({key: "ui.nav.file_browser"})} title={coreT({key: "ui.nav.file_browser"})} icon="folder" onPress={() => navigateTo('GlobalTemplate')} />
                </PreferenceGroup>
                <PreferenceGroup title={coreT({key: "ui.common.model"})}>
                    <PreferenceLinkRow testID="profile-current-model" accessibilityLabel={coreT({key: "ui.session.current_model"})} title={coreT({key: "ui.session.current_model"})} icon="cpu" tintByName={modelLabel} value={modelLabel} onPress={() => setModelPickerVisible(true)} />
                    <PreferenceLinkRow testID="profile-providers" accessibilityLabel={coreT({key: "ui.nav.providers"})} title={coreT({key: "ui.nav.providers"})} icon="plug" onPress={() => navigateTo('Providers')} />
                </PreferenceGroup>
                <PreferenceGroup title={coreT({key: "ui.nav.profile_agents"})}>
                    <PreferenceLinkRow testID="profile-current-agent" accessibilityLabel={coreT({key: "ui.session.current_agent"})} title={coreT({key: "ui.session.current_agent"})} icon="user" tintByName={agentLabel} value={agentLabel} onPress={() => setAgentPickerVisible(true)} />
                    <PreferenceLinkRow testID="profile-agents" accessibilityLabel={coreT({key: "ui.nav.agent_settings"})} title={coreT({key: "ui.nav.agent_settings"})} icon="user" onPress={() => navigateTo('AgentsSettings')} />
                </PreferenceGroup>
                <PreferenceGroup>
                    <PreferenceLinkRow testID="profile-mcp" accessibilityLabel={coreT({key: "ui.nav.mcp_servers"})} title={coreT({key: "ui.nav.mcp_servers"})} icon="sliders" onPress={() => navigateTo('McpServers')} />
                </PreferenceGroup>
                <PreferenceGroup>
                    <PreferenceLinkRow testID="profile-search" accessibilityLabel={coreT({key: "ui.nav.search_engines"})} title={coreT({key: "ui.nav.search_engines"})} icon="search" onPress={() => navigateTo('SearchEngines')} />
                </PreferenceGroup>
                <PreferenceGroup>
                    <PreferenceLinkRow testID="profile-skills" accessibilityLabel={coreT({key: "ui.nav.skills_manage"})} title={coreT({key: "ui.nav.skills_manage"})} icon="sparkles" onPress={() => navigateTo('SkillsSettings')} />
                </PreferenceGroup>
                <PreferenceGroup title={coreT({key: "ui.nav.settings_data"})}>
                    <PreferenceLinkRow testID="profile-storage" accessibilityLabel={coreT({key: "ui.nav.storage"})} title={coreT({key: "ui.nav.storage"})} icon="database" onPress={() => navigateTo('StorageConfig')} />
                    <PreferenceLinkRow testID="profile-cloud-sync" accessibilityLabel={coreT({key: "ui.nav.cloud_sync"})} title={coreT({key: "ui.nav.cloud_sync"})} icon="cloud" onPress={() => navigateTo('CloudSyncStorage')} />
                    <PreferenceLinkRow testID="profile-token-stats" accessibilityLabel={coreT({key: "ui.nav.token_stats"})} title={coreT({key: "ui.nav.token_stats"})} icon="chart" onPress={() => navigateTo('TokenUsageStats')} />
                    <PreferenceStepperRow
                        testID="profile-version-retention"
                        accessibilityLabel={coreT({key: "ui.chat_config.version_retention_limit"})}
                        title={coreT({key: "ui.chat_config.version_retention_limit"})}
                        icon="layers"
                        min={1}
                        max={RETENTION_LIMIT_MAX}
                        preference={retentionPreference}
                    />
                </PreferenceGroup>
                <PreferenceGroup title={coreT({key: "ui.nav.profile_chat"})}>
                    <PreferenceLinkRow testID="profile-chat-config" accessibilityLabel={coreT({key: "ui.chat_config.title"})} title={coreT({key: "ui.chat_config.title"})} icon="chat" onPress={() => navigateTo('ChatConfig')} />
                    <PreferenceLinkRow testID="profile-smart-sort" accessibilityLabel={coreT({key: "ui.nav.settings_smart_sort"})} title={coreT({key: "ui.nav.settings_smart_sort"})} icon="sort" onPress={() => navigateTo('SmartSortRules')} />
                </PreferenceGroup>
                <PreferenceGroup title={coreT({key: "ui.nav.profile_appearance"})}>
                    <PreferenceSegmentRow testID="profile-theme-mode" accessibilityLabel={coreT({key: "ui.chat_config.theme_mode"})} title={coreT({key: "ui.chat_config.theme_mode"})} icon="sun" options={THEME_MODE_OPTIONS} preference={themeModePreference} disabled={followSystem} />
                    <PreferenceSwitchRow testID="profile-follow-system" accessibilityLabel={coreT({key: "ui.chat_config.follow_system"})} title={coreT({key: "ui.chat_config.follow_system"})} icon="contrast" preference={followSystemPreference} />
                    <PreferenceLinkRow testID="profile-theme-seed" accessibilityLabel={coreT({key: "ui.chat_config.theme_seed"})} title={coreT({key: "ui.chat_config.theme_seed"})} icon="palette" value={seedColor} onPress={() => navigation.navigate('ThemePicker')} />
                    <PreferenceSwitchRow
                        testID="profile-rich-text"
                        accessibilityLabel={coreT({key: "ui.chat_config.rich_text"})}
                        title={coreT({key: "ui.chat_config.rich_text"})}
                        icon="doc"
                        help={richText ? coreT({key: "ui.chat_config.rich_text_on"}) : coreT({key: "ui.chat_config.rich_text_off"})}
                        preference={richTextPreference}
                    />
                    <PreferenceSwitchRow
                        testID="profile-notifications"
                        accessibilityLabel={coreT({key: "ui.chat_config.notifications"})}
                        title={coreT({key: "ui.chat_config.notifications"})}
                        icon="bell"
                        help={notifications ? coreT({key: "ui.chat_config.notifications_on"}) : coreT({key: "ui.chat_config.notifications_off"})}
                        preference={notificationPreference}
                    />
                    {Platform.OS === 'android' ? (
                        <PreferenceRow
                            testID="profile-notification-permission"
                            accessibilityLabel={coreT({key: "ui.chat_config.notification_permission"})}
                            icon="bell-off"
                            title={coreT({key: "ui.chat_config.notification_permission"})}
                            value={permissionLabel}
                            onPress={handleNotificationPermissionPress}
                        />
                    ) : null}
                </PreferenceGroup>
                <PreferenceGroup>
                    <PreferenceLinkRow testID="profile-about" accessibilityLabel={coreT({key: "ui.nav.about"})} title={coreT({key: "ui.nav.about"})} icon="info" onPress={() => navigateTo('About')} />
                </PreferenceGroup>
            </SettingsPage>
            <ModelPickerModal visible={modelPickerVisible} onClose={() => setModelPickerVisible(false)} onSelected={() => refreshModelLabel().catch(() => undefined)} />
            <AgentPickerModal visible={agentPickerVisible} onClose={() => setAgentPickerVisible(false)} onSelected={() => refreshAgentLabel().catch(() => undefined)} />
        </View>
    );
}

const styles = StyleSheet.create({
    root: {flex: 1},
});
