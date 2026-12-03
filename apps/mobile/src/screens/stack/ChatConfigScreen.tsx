/**
 * 聊天相关偏好：父会话流式、子会话流式、思考提示词、富文本消息，以及压缩配置；
 * 外观入口：主题色（跳取色页）、明暗模式（浅色/深色分段，跟随系统时禁用）与跟随系统明暗。
 *
 * 页面用 ui/preference-row 的行拼成；落盘与失败提示由页面自己管（行的 preference 走草稿模式）：
 * 开关「乐观更新 + 失败回滚」后 toast 带原因的「保存失败」，明暗分段只 toast 不回滚。
 */
import React, {useCallback, useState} from 'react';
import {DEFAULT_HIDE_START_DEPTH, type CompactionConditions} from '@novel-master/core/compaction';
import {useFocusEffect, useNavigation} from '@react-navigation/native';
import {Platform} from 'react-native';
import {Services} from '@/lib/service/services';
import {useTheme} from '../../ui/theme/ThemeContext';
import type {ThemeMode} from '../../ui/theme/tokens';
import {useToast} from '@/shell/providers/ToastHost';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '../../i18n/core';
import {Result} from '@novel-master/core/errors';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {EmojiIcon} from '@/ui/icon-tile/EmojiIcon';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceLinkRow} from '@/ui/preference-row/PreferenceLinkRow';
import {PreferenceRow} from '@/ui/preference-row/PreferenceRow';
import {PreferenceSegmentRow} from '@/ui/preference-row/PreferenceSegmentRow';
import {PreferenceSwitchRow} from '@/ui/preference-row/PreferenceSwitchRow';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {RootStackParamList} from '../../navigation/types';

const DEFAULT_CONDITIONS: CompactionConditions = {
    schemaVersion: 4,
    enabled: false,
    tokenRatio: 0.8,
    hideStartDepth: DEFAULT_HIDE_START_DEPTH,
};

// 明暗分段两档：value 跟手选值（manualMode）而非仲裁后的 mode，跟随系统时控件整体禁用（明暗由系统决定）。
const THEME_MODE_OPTIONS: {value: ThemeMode; label: string}[] = [
    {value: 'light', label: coreT({key: "ui.chat_config.theme_light"})},
    {value: 'dark', label: coreT({key: "ui.chat_config.theme_dark"})},
];

export function ChatConfigScreen() {
    const {seedColor, manualMode, followSystem, setFollowSystem, setMode} = useTheme();
    const {showToast} = useToast();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const [llmStreamEnabled, setLlmStreamEnabled] = useState(true);
    const [subagentStreamEnabled, setSubagentStreamEnabled] = useState(true);
    const [thinkingContextEnabled, setThinkingContextEnabled] = useState(true);
    const [chatRichTextEnabled, setChatRichTextEnabled] = useState(false);
    const [messageNotificationEnabled, setMessageNotificationEnabled] = useState(false);
    // 「通知权限」行三态：checking 兼作首帧占位与手动申请中的防重入标记。
    const [notificationPermission, setNotificationPermission] = useState<'authorized' | 'denied' | 'checking'>('checking');

    const [compactionEnabled, setCompactionEnabled] = useState(false);
    const [compactionTokenRatio, setCompactionTokenRatio] = useState('0.8');
    const [compactionHideStartDepth, setCompactionHideStartDepth] = useState(String(DEFAULT_HIDE_START_DEPTH));

    const refreshStreamPref = useCallback(async () => {
        const pref = await Services.get().chatConfig.preferences.getLlmStreamEnabled();
        // 读取失败静默保持（错误通道迁移四期：旧 rejection 被焦点 .catch 吞掉，同款）。
        if (!pref.ok) {
            return;
        }
        setLlmStreamEnabled(pref.value);
    }, []);

    const refreshSubagentStreamPref = useCallback(async () => {
        const pref = await Services.get().chatConfig.preferences.getSubagentStreamEnabled();
        // 读取失败静默保持（错误通道迁移四期：旧 rejection 被焦点 .catch 吞掉，同款）。
        if (!pref.ok) {
            return;
        }
        setSubagentStreamEnabled(pref.value);
    }, []);

    const refreshThinkingContextPref = useCallback(async () => {
        const pref = await Services.get().chatConfig.preferences.getThinkingContextEnabled();
        // 读取失败静默保持（错误通道迁移四期：旧 rejection 被焦点 .catch 吞掉，同款）。
        if (!pref.ok) {
            return;
        }
        setThinkingContextEnabled(pref.value);
    }, []);

    const refreshChatRichTextPref = useCallback(async () => {
        setChatRichTextEnabled(await Services.get().chatConfig.richText.read());
    }, []);

    const refreshMessageNotificationPref = useCallback(async () => {
        setMessageNotificationEnabled(await Services.get().chatConfig.notifications.read());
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

    const refreshCompaction = useCallback(async () => {
        const stored = await Services.get().chatConfig.compaction.getConditions();
        // 读取失败静默保持（错误通道迁移四期：旧 rejection 被焦点 .catch 吞掉，同款）。
        if (!stored.ok) {
            return;
        }
        const c = stored.value ?? DEFAULT_CONDITIONS;
        setCompactionEnabled(c.enabled);
        setCompactionTokenRatio(c.tokenRatio != null ? String(c.tokenRatio) : '');
        setCompactionHideStartDepth(c.hideStartDepth != null ? String(c.hideStartDepth) : String(DEFAULT_HIDE_START_DEPTH));
    }, []);

    const onScreenFocus = useCallback(() => {
        refreshStreamPref().catch(() => undefined);
        refreshSubagentStreamPref().catch(() => undefined);
        refreshThinkingContextPref().catch(() => undefined);
        refreshChatRichTextPref().catch(() => undefined);
        refreshMessageNotificationPref().catch(() => undefined);
        refreshNotificationPermission().catch(() => undefined);
        refreshCompaction().catch(() => undefined);
    }, [refreshStreamPref, refreshSubagentStreamPref, refreshThinkingContextPref, refreshChatRichTextPref, refreshMessageNotificationPref, refreshNotificationPermission, refreshCompaction]);
    useFocusEffect(onScreenFocus);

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

    // 明暗分段直接吃 context 的手选值（provider 已乐观更新内存），失败只 toast，无本地状态可回滚。
    const changeThemeMode = useCallback((next: ThemeMode) => {
        setMode(next).then(saved => {
            if (!saved.ok) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.save_failed"}), saved.error));
            }
        }).catch(() => undefined);
    }, [setMode, showToast]);

    // 四个偏好开关采用「乐观更新 + 失败回滚」：先立即翻转开关保证跟手，
    // 持久化 reject 时回滚到原值并 toast（未选「成功才翻转」——那会让开关
    // 在异步写入期间显得无响应）。回调里依次传写入动作与回滚动作。
    const persistSwitchWithRollback = useCallback(
        // persist 要么 reject（core 偏好的 setter），要么返回 Result（本地布尔偏好的写入）：两种失败都回滚并提示。
        async (persist: () => Promise<void | Result<void, unknown>>, rollback: () => void) => {
            let failure: unknown;
            try {
                const saved = await persist();
                if (saved != null && saved.ok === false) failure = saved.error;
            } catch (cause) {
                failure = cause;
            }
            if (failure === undefined) return;
            rollback();
            showToast(ToastMessage.toast(coreT({key: "ui.common.save_failed"}), failure));
        },
        [showToast],
    );

    // 压缩配置改为即时保存（保存按钮已移除）：开关切换 / 输入完成即落库。
    // 从「即将生效的值」组装完整 conditions；校验失败或写库失败返回 false，
    // 由调用方决定回滚（开关回滚到原值；输入框保留用户输入待下次提交）。
    const persistCompaction = useCallback(
        async (next?: {enabled?: boolean; tokenRatio?: string; hideStartDepth?: string}): Promise<boolean> => {
            const enabled = next?.enabled ?? compactionEnabled;
            const ratioText = next?.tokenRatio ?? compactionTokenRatio;
            const hideText = next?.hideStartDepth ?? compactionHideStartDepth;
            const ratio = ratioText.trim() ? Number(ratioText) : undefined;
            const hide = hideText.trim() ? Number(hideText) : undefined;
            if (ratio != null && !Number.isFinite(ratio)) {
                showToast(coreT({key: "ui.chat_config.token_ratio_number"}));
                return false;
            }
            if (hide != null && !Number.isFinite(hide)) {
                showToast(coreT({key: "ui.chat_config.hidden_depth_number"}));
                return false;
            }
            if (enabled && ratio == null) {
                showToast(coreT({key: "ui.chat_config.token_ratio_required"}));
                return false;
            }
            const conditions: CompactionConditions = {
                schemaVersion: 4,
                enabled,
                ...(ratio != null ? {tokenRatio: ratio} : {}),
                ...(hide != null ? {hideStartDepth: hide} : {}),
            };
            try {
                await Services.get().chatConfig.compaction.setConditions(conditions);
                return true;
            } catch (error) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.save_failed"}), error));
                return false;
            }
        },
        [compactionEnabled, compactionTokenRatio, compactionHideStartDepth, showToast],
    );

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
        <SettingsPage testID="chat-config">
            <PreferenceGroup>
                <PreferenceSwitchRow
                    testID="chat-config-stream-parent"
                    accessibilityLabel={coreT({key: "ui.chat_config.stream_parent"})}
                    icon={<EmojiIcon glyph="⚡" />}
                    title={coreT({key: "ui.chat_config.stream_parent"})}
                    help={llmStreamEnabled ? coreT({key: "ui.chat_config.stream_parent_on"}) : coreT({key: "ui.chat_config.stream_parent_off"})}
                    preference={{mode: 'draft', value: llmStreamEnabled, onChange: enabled => {
                        setLlmStreamEnabled(enabled);
                        void persistSwitchWithRollback(
                            () => Services.get().chatConfig.preferences.setLlmStreamEnabled(enabled),
                            () => setLlmStreamEnabled(!enabled),
                        );
                    }}}
                />
                <PreferenceSwitchRow
                    testID="chat-config-stream-sub"
                    accessibilityLabel={coreT({key: "ui.chat_config.stream_sub"})}
                    icon={<EmojiIcon glyph="🤖" />}
                    title={coreT({key: "ui.chat_config.stream_sub"})}
                    help={subagentStreamEnabled ? coreT({key: "ui.chat_config.stream_sub_on"}) : coreT({key: "ui.chat_config.stream_sub_off"})}
                    preference={{mode: 'draft', value: subagentStreamEnabled, onChange: enabled => {
                        setSubagentStreamEnabled(enabled);
                        void persistSwitchWithRollback(
                            () => Services.get().chatConfig.preferences.setSubagentStreamEnabled(enabled),
                            () => setSubagentStreamEnabled(!enabled),
                        );
                    }}}
                />
                <PreferenceSwitchRow
                    testID="chat-config-thinking-prompt"
                    accessibilityLabel={coreT({key: "ui.chat_config.thinking_prompt"})}
                    icon={<EmojiIcon glyph="🧠" />}
                    title={coreT({key: "ui.chat_config.thinking_prompt"})}
                    help={coreT({key: "ui.chat_config.thinking_prompt_hint"})}
                    preference={{mode: 'draft', value: thinkingContextEnabled, onChange: enabled => {
                        setThinkingContextEnabled(enabled);
                        void persistSwitchWithRollback(
                            () => Services.get().chatConfig.preferences.setThinkingContextEnabled(enabled),
                            () => setThinkingContextEnabled(!enabled),
                        );
                    }}}
                />
                <PreferenceSwitchRow
                    testID="chat-config-rich-text"
                    accessibilityLabel={coreT({key: "ui.chat_config.rich_text"})}
                    icon={<EmojiIcon glyph="📝" />}
                    title={coreT({key: "ui.chat_config.rich_text"})}
                    help={chatRichTextEnabled ? coreT({key: "ui.chat_config.rich_text_on"}) : coreT({key: "ui.chat_config.rich_text_off"})}
                    preference={{mode: 'draft', value: chatRichTextEnabled, onChange: enabled => {
                        setChatRichTextEnabled(enabled);
                        void persistSwitchWithRollback(
                            () => Services.get().chatConfig.richText.write(enabled),
                            () => setChatRichTextEnabled(!enabled),
                        );
                    }}}
                />

                <PreferenceSwitchRow
                    testID="chat-config-notifications"
                    accessibilityLabel={coreT({key: "ui.chat_config.notifications"})}
                    icon={<EmojiIcon glyph="🔔" />}
                    title={coreT({key: "ui.chat_config.notifications"})}
                    help={messageNotificationEnabled ? coreT({key: "ui.chat_config.notifications_on"}) : coreT({key: "ui.chat_config.notifications_off"})}
                    preference={{mode: 'draft', value: messageNotificationEnabled, onChange: enabled => {
                        setMessageNotificationEnabled(enabled);
                        void persistSwitchWithRollback(
                            async () => {
                                const saved = await Services.get().chatConfig.notifications.write(enabled);
                                if (!saved.ok) {
                                    return saved;
                                }
                                // 存储已持久化，通知模块的进程级副作用失败只 toast 不回滚
                                //（不易回滚，下次启动按存储态收敛）。
                                Services.get().notifications.setResidentEnabled(enabled).catch(cause => {
                                    showToast(ToastMessage.toast(coreT({key: "ui.chat_config.keepalive_toggle_failed"}), cause));
                                });
                                if (enabled) {
                                    // 关→开：权限申请前移到开关切换（拒绝过一次后不再自动弹）。
                                    Services.get().notifications.ensurePermission().catch(cause => {
                                        showToast(ToastMessage.toast(coreT({key: "ui.chat_config.permission_request_failed"}), cause));
                                    });
                                }
                            },
                            () => setMessageNotificationEnabled(!enabled),
                        );
                    }}}
                />

                {Platform.OS === 'android' ? (
                    <PreferenceRow
                        testID="chat-config-notification-permission"
                        accessibilityLabel={coreT({key: "ui.chat_config.notification_permission"})}
                        icon={<EmojiIcon glyph="🔔" />}
                        title={coreT({key: "ui.chat_config.notification_permission"})}
                        value={permissionLabel}
                        onPress={handleNotificationPermissionPress}
                    />
                ) : null}

                <PreferenceLinkRow
                    testID="chat-config-theme-seed"
                    accessibilityLabel={coreT({key: "ui.chat_config.theme_seed"})}
                    icon={<EmojiIcon glyph="🎨" />}
                    title={coreT({key: "ui.chat_config.theme_seed"})}
                    value={seedColor}
                    onPress={() => navigation.navigate("ThemePicker")}
                />
                <PreferenceSegmentRow
                    testID="chat-config-themeMode"
                    accessibilityLabel={coreT({key: "ui.chat_config.theme_mode"})}
                    icon={<EmojiIcon glyph="🌞" />}
                    title={coreT({key: "ui.chat_config.theme_mode"})}
                    options={THEME_MODE_OPTIONS}
                    preference={{mode: 'draft', value: manualMode, onChange: changeThemeMode}}
                    disabled={followSystem}
                />
                <PreferenceSwitchRow
                    testID="chat-config-follow-system"
                    accessibilityLabel={coreT({key: "ui.chat_config.follow_system"})}
                    icon={<EmojiIcon glyph="🌗" />}
                    title={coreT({key: "ui.chat_config.follow_system"})}
                    preference={{mode: 'draft', value: followSystem, onChange: enabled => {
                        void persistSwitchWithRollback(
                            () => setFollowSystem(enabled),
                            () => setFollowSystem(!enabled),
                        );
                    }}}
                />
            </PreferenceGroup>

            <PreferenceGroup testID="chat-config-compaction" title={coreT({key: "ui.chat_config.compact_section"})} hint={coreT({key: "ui.chat_config.compact_hint"})}>
                <PreferenceTextRow
                    testID="chat-config-compaction-hidden-depth"
                    accessibilityLabel={coreT({key: "ui.chat_config.hidden_start_depth"})}
                    title={coreT({key: "ui.chat_config.hidden_start_depth"})}
                    placeholder="6"
                    keyboardType="number-pad"
                    autoCorrect={false}
                    preference={{mode: 'draft', value: compactionHideStartDepth, onChange: next => {
                        setCompactionHideStartDepth(next);
                        void persistCompaction({hideStartDepth: next});
                    }}}
                />
                <PreferenceSwitchRow
                    testID="chat-config-compaction-enabled"
                    accessibilityLabel={coreT({key: "ui.chat_config.auto_compact"})}
                    title={coreT({key: "ui.chat_config.auto_compact"})}
                    preference={{mode: 'draft', value: compactionEnabled, onChange: enabled => {
                        setCompactionEnabled(enabled);
                        // 即时保存：无效（启用但无有效比例）或写库失败都回滚开关。
                        void persistCompaction({enabled}).then(ok => {
                            if (!ok) {
                                setCompactionEnabled(!enabled);
                            }
                        });
                    }}}
                />
                {compactionEnabled ? (
                    <PreferenceTextRow
                        testID="chat-config-compaction-token-ratio"
                        accessibilityLabel={coreT({key: "ui.chat_config.token_ratio"})}
                        title={coreT({key: "ui.chat_config.token_ratio"})}
                        placeholder="0.8"
                        keyboardType="decimal-pad"
                        autoCorrect={false}
                        preference={{mode: 'draft', value: compactionTokenRatio, onChange: next => {
                            setCompactionTokenRatio(next);
                            void persistCompaction({tokenRatio: next});
                        }}}
                    />
                ) : null}
            </PreferenceGroup>
        </SettingsPage>
    );
}
