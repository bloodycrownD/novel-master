/**
 * MCP 服务器列表页（spec mcp-support Step 14）：全部已配置服务器按
 * `mcp.servers()` 动态渲染 + 行内启用开关 + 行菜单（删除）+ 顶栏「新建」
 * 动作位；点击行进详情页。
 *
 * 状态标签读连接管理器的 `serverStatuses()`（spec §五：server 级状态唯一读取
 * 面），有已连接 / 连接中 / 已断开 / 未连接四态；server 带失败时副标题直显
 * `failure.detail` 原文（不自写文案）。进列表页对 pending / disconnected 的
 * 服务器经 `connectUnconnected()` 自动补一轮连接（每次进入只一轮，发起后不等、
 * 立即与结束后各重读一次状态；已连接 / 连接中 / 已失败不动），下拉刷新按重新
 * 进入处理会再发起一轮。长说明收进标题栏「?」帮助弹窗（照 SearchEnginesScreen 先例）。
 */
import React, {useCallback, useRef, useState} from 'react';
import {RefreshControl, StyleSheet, Text, View} from 'react-native';
import {useFocusEffect, useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {McpServerConfig, McpServerStatus} from '@novel-master/core/mcp';
import {BottomSheetMenu} from '@/ui/sheet/BottomSheetMenu';
import {HelpSection} from '@/components/common/HelpSection';
import {HelpIcon} from '@/ui/icons/TabIcons';
import {ModalShell} from '@/ui/dialog/ModalShell';
import {Badge} from '@/ui/badge/Badge';
import {Button} from '@/ui/button/Button';
import {IconButton} from '@/ui/button/IconButton';
import {ListCard} from '@/ui/list-card/ListCard';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {PreferenceSwitch} from '@/ui/preference-row/PreferenceSwitch';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {useDismissOverlaysOnBlur} from '@/lib/hooks/common/useDismissOverlaysOnBlur';
import {useFocusListReload} from '@/hooks/useFocusListReload';
import {Services} from '@/lib/service/services';
import {useStackOverrideSetter} from '@/navigation/HeaderContext';
import type {RootStackParamList} from '@/navigation/types';
import {useTheme} from '@/ui/theme/ThemeContext';
import {useToast} from '@/shell/providers/ToastHost';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/i18n/core';
import {settingsTranslator} from '@/i18n/settings';
import {LogFactory} from '@novel-master/core/log';
import type {SettingsMessageKey} from '@novel-master/core/settings';

type Nav = NativeStackNavigationProp<RootStackParamList>;

/** 列表行：配置 × 连接状态（status 缺失时按 pending 兜底）。 */
interface McpServerRow {
    readonly config: McpServerConfig;
    readonly status: McpServerStatus;
}

const EMPTY_ROWS: readonly McpServerRow[] = [];
const log = LogFactory.create('mcp.servers');

/** 列表状态标签：已连接 / 连接中 / 已断开 / 未连接（从未尝试与已失败同标「未连接」；失败原因另由副标题直显 failure.detail）。 */
const statusLabelKey = (status: McpServerStatus): SettingsMessageKey => {
    switch (status.state) {
        case 'ready':
            return 'settings.mcp.list.connected';
        case 'connecting':
            return 'settings.mcp.list.connecting';
        // 已断开复用详情页的键（list.disconnected 的键值是「未连接」，别接错）。
        case 'disconnected':
            return 'settings.mcp.detail.status_disconnected';
        default:
            return 'settings.mcp.list.disconnected';
    }
};

export function McpServersScreen() {
    const {tokens} = useTheme();
    const {showToast} = useToast();
    const mcp = Services.get().mcp.mcp;
    const navigation = useNavigation<Nav>();
    const setStackOverride = useStackOverrideSetter();
    /** 行菜单当前指向的 server（undefined = 收起）。 */
    const [menuServerId, setMenuServerId] = useState<string | undefined>();
    /** 行开关写库进行中的 server id（互斥连点；在途时禁用全部行开关，与 deleting 同口径）。 */
    const [toggling, setToggling] = useState<string | undefined>();
    /** 待确认删除的 server（undefined = 弹窗收起）。 */
    const [pendingDelete, setPendingDelete] = useState<string | undefined>();
    /** 删除写库进行中。 */
    const [deleting, setDeleting] = useState(false);
    /** 使用说明弹窗开关（标题栏「?」按钮）。 */
    const [helpVisible, setHelpVisible] = useState(false);

    const dismissAllOverlays = useCallback(() => {
        setMenuServerId(undefined);
        setPendingDelete(undefined);
        setHelpVisible(false);
    }, []);

    useDismissOverlaysOnBlur(dismissAllOverlays);

    // 标题栏 override：顶栏与页面同底色，「新建」在顶栏动作位、右侧与「?」帮助按钮并排
    // （照 SearchEnginesScreen：useFocusEffect 重设，详情页返回时列表页重新聚焦须重挂，
    // 否则「?」按钮与「新建」丢失）。
    const syncHeaderOverride = useCallback(() => {
        setStackOverride({
            title: coreT({key: 'ui.nav.mcp_servers'}),
            blendWithPage: true,
            showMenu: true,
            menuIcon: <HelpIcon color={tokens.primary} />,
            onMenu: () => setHelpVisible(true),
            action: <IconButton line="plus-square" tone="primary" testID="mcp-servers-create" accessibilityLabel={settingsTranslator({key: 'settings.mcp.detail.create_action'})} onPress={() => navigation.navigate('McpServerDetail', undefined)} />,
        });
        return () => setStackOverride(undefined);
    }, [setStackOverride, tokens.text, navigation]);
    useFocusEffect(syncHeaderOverride);

    const {rows, loading, error, reload, setRows} = useFocusListReload({
        fetcher: useCallback(async () => {
            const read = await mcp.reload();
            // nm-throw: keep — fetcher 槽位契约：读失败进 useFocusListReload 的 error 态（UI 边界展示通道）
            if (!read.ok) throw read.error;
            const statuses = new Map(mcp.connectionManager.serverStatuses().map(status => [status.serverId, status]));
            return mcp.servers().map(config => ({config, status: statuses.get(config.id) ?? {serverId: config.id, state: 'pending' as const}}));
        }, [mcp]),
        fallbackValue: EMPTY_ROWS,
    });

    /** 本轮自动连接是否已发起（进页标志：状态重读不得再次发起，防「重读 → 再发起」循环）。 */
    const roundFired = useRef(false);

    // nm-style: keep-local — 一轮自动连接的编排（发起 + 前后两次重读 + 进页标志），内联进 focus 回调会拆散标志与重读时序
    /** 发起一轮自动连接：发起后立即重读一次，结束后再重读一次；不等结果、不挡首屏。 */
    const fireConnectRound = useCallback(() => {
        if (roundFired.current) {
            return;
        }
        roundFired.current = true;
        const round = mcp.connectionManager.connectUnconnected();
        void reload({silent: true});
        void round.finally(() => {
            void reload({silent: true});
        });
    }, [mcp, reload]);

    // 进列表页（含从详情页返回）按重新进入处理：重置标志并发起一轮；pending / disconnected 的圈定由连接管理器做（已连接 / 连接中 / 已失败不动）。
    const onScreenFocus = useCallback(() => {
        roundFired.current = false;
        fireConnectRound();
    }, [fireConnectRound]);
    useFocusEffect(onScreenFocus);

    // 下拉刷新算重新进入：重置标志再发起一轮。
    const onRefresh = useCallback(() => {
        roundFired.current = false;
        fireConnectRound();
        return reload();
    }, [fireConnectRound, reload]);

    /** 连接某一行（开关打开的显式动作）并在结束后回读状态，不阻塞界面。 */
    const connectRow = (serverId: string) => {
        const syncRow = () => {
            const status = mcp.connectionManager.serverStatuses().find(candidate => candidate.serverId === serverId);
            if (status != null) setRows(current => current.map(row => (row.config.id === serverId ? {config: row.config, status} : row)));
        };
        // 业务失败不走 reject（由状态标签与副标题直显）；这里只会接到「服务器不在配置里」这类编程错误，留一条日志，不静默吞掉。
        const done = mcp.connect(serverId).catch((error: unknown) => {
            log.warn(`MCP 行开关连接意外中止: ${serverId} ${String(error)}`);
        });
        syncRow();
        void done.finally(syncRow);
    };

    const menuRow = rows.find(row => row.config.id === menuServerId);
    const deleteRow = rows.find(row => row.config.id === pendingDelete);
    // 删除确认文案提前拼好：模板串含 CJK 长文案，内联进 JSX 会被 prettier 拆行。
    let deleteNotice = '';
    if (deleteRow != null) {
        deleteNotice = settingsTranslator({key: 'settings.mcp.delete_notice', params: {id: deleteRow.config.id}});
    }

    // 首载转圈 / 失败给重试 / 空态文案 / 就绪渲染列表
    let bodyNode: React.ReactNode;
    if (loading && rows.length === 0) {
        bodyNode = <ListStateView kind="loading" testID="mcp-servers-state" />;
    } else if (error) {
        bodyNode = <ListStateView kind="error" message={error} actionLabel={settingsTranslator({key: 'settings.mcp.list.retry.mobile'})} onAction={() => void reload()} testID="mcp-servers-state" />;
    } else if (rows.length === 0) {
        bodyNode = <ListStateView kind="empty" message={settingsTranslator({key: 'settings.mcp.list.empty'})} testID="mcp-servers-state" />;
    } else {
        bodyNode = (
            // 每台服务器一张独立卡片（与服务商列表同款）；状态标签放徽标位，开关与行菜单并排进行尾槽。
            <View style={styles.list} testID="mcp-servers-group">
                {rows.map(item => {
                    // 开关本身已表达启停态，副标题给描述（选填，可为空）；有失败时直显 failure.detail 原文（core 事实提示，不自写文案）。
                    const description = item.config.description.trim();
                    const failureText = item.status.failure?.detail ?? null;
                    const subtitle = [description.length > 0 ? description : null, failureText].filter(part => part != null).join(' · ');
                    const statusLabel = settingsTranslator({key: statusLabelKey(item.status)});
                    return (
                        <ListCard
                            key={item.config.id}
                            testID={`mcp-server-row-${item.config.id}`}
                            accessibilityLabel={item.config.id}
                            onPress={() => navigation.navigate('McpServerDetail', {serverId: item.config.id})}
                            line="plug"
                            tintByName={item.config.id}
                            title={item.config.id}
                            subtitle={subtitle}
                            badges={
                                // 已连接用主题色档，其余中性档（徽标没有成功色档）；失败原文进副标题与详情页。
                                <Badge tone={item.status.state === 'ready' ? 'primary' : 'neutral'} variant="soft" testID={`mcp-server-status-${item.config.id}`}>
                                    {statusLabel}
                                </Badge>
                            }
                            badgesOnSubtitle
                            trailing={
                                <View style={styles.rowMeta}>
                                    <PreferenceSwitch
                                        testID={`mcp-server-switch-${item.config.id}`}
                                        accessibilityLabel={item.config.id}
                                        value={item.config.enabled}
                                        disabled={deleting || toggling != null || item.status.state === 'connecting'}
                                        onChange={async next => {
                                            // 行开关：乐观翻转 + 失败回滚同一行；toggling 互斥保证同刻只有一行写库在途，在途时全部行开关禁用（呈 disabled 而非静默吞点击）。
                                            if (toggling != null) {
                                                return;
                                            }
                                            setToggling(item.config.id);
                                            setRows(current => current.map(row => (row.config.id === item.config.id ? {config: {...row.config, enabled: next}, status: row.status} : row)));
                                            try {
                                                await mcp.setEnabled(item.config.id, next);
                                                if (next) connectRow(item.config.id);
                                            } catch (cause) {
                                                setRows(current => current.map(row => (row.config.id === item.config.id ? {config: {...row.config, enabled: !next}, status: row.status} : row)));
                                                showToast(ToastMessage.toast(settingsTranslator({key: 'settings.mcp.toast.toggle_failed.mobile'}), cause), {kind: 'error'});
                                            } finally {
                                                setToggling(undefined);
                                            }
                                        }}
                                    />
                                    <IconButton line="dots" testID={`mcp-server-menu-${item.config.id}`} accessibilityLabel={coreT({key: 'ui.common.more'})} onPress={() => setMenuServerId(item.config.id)} />
                                </View>
                            }
                        />
                    );
                })}
            </View>
        );
    }

    return (
        <SettingsPage testID="mcp-servers" refreshControl={<RefreshControl refreshing={loading} onRefresh={onRefresh} />}>
            {bodyNode}
            <BottomSheetMenu
                visible={menuServerId != null}
                title={menuRow?.config.id}
                items={[{label: settingsTranslator({key: 'settings.mcp.list.menu.delete'}), action: 'delete', danger: true, line: 'trash', disabled: deleting}]}
                onClose={() => setMenuServerId(undefined)}
                onSelect={action => {
                    const serverId = menuServerId;
                    setMenuServerId(undefined);
                    if (serverId == null) {
                        return;
                    }
                    if (action === 'delete') {
                        setPendingDelete(serverId);
                    }
                }}
            />
            {/* 删除确认：配置与 SKSP 密钥（bearer / headers / oauth）一并清除，不可撤销。 */}
            <ModalShell visible={pendingDelete != null} onClose={() => setPendingDelete(undefined)} variant="center" animationType="fade" panelStyle={styles.helpPanel}>
                <Text style={[styles.helpTitle, {color: tokens.text}]}>{settingsTranslator({key: 'settings.mcp.delete_title'})}</Text>
                <Text style={[styles.confirmBody, {color: tokens.textSecondary}]}>{deleteNotice}</Text>
                <View style={styles.confirmActions}>
                    <Button mode="text" tone="neutral" onPress={() => setPendingDelete(undefined)} disabled={deleting} testID="mcp-servers-delete-cancel">
                        {settingsTranslator({key: 'settings.mcp.list.cancel'})}
                    </Button>
                    <Button mode="text" tone="danger" loading={deleting} onPress={() => {
                        if (pendingDelete == null || deleting) {
                            return;
                        }
                        setDeleting(true);
                        void (async () => {
                            try {
                                await mcp.remove(pendingDelete);
                                showToast(settingsTranslator({key: 'settings.mcp.toast.deleted'}), {kind: 'success'});
                                setPendingDelete(undefined);
                                await reload({silent: true});
                            } catch (cause) {
                                showToast(ToastMessage.toast(settingsTranslator({key: 'settings.mcp.toast.delete_failed.mobile'}), cause), {kind: 'error'});
                            } finally {
                                setDeleting(false);
                            }
                        })();
                    }} testID="mcp-servers-delete-confirm">
                        {settingsTranslator({key: 'settings.mcp.list.menu.delete'})}
                    </Button>
                </View>
            </ModalShell>
            {/* 使用说明弹窗：开关 / 认证（只讲事实的两段；失败原文已由状态位置直显，不再收录入口说明），无输入不避键盘。 */}
            <ModalShell visible={helpVisible} onClose={() => setHelpVisible(false)} variant="center" animationType="fade" panelStyle={styles.helpPanel}>
                <Text style={[styles.helpTitle, {color: tokens.text}]}>{coreT({key: 'ui.nav.mcp_servers'})}</Text>
                <HelpSection tokens={tokens} title={settingsTranslator({key: 'settings.mcp.help.toggle.title'})} body={settingsTranslator({key: 'settings.mcp.help.toggle.body'})} />
                <HelpSection tokens={tokens} title={settingsTranslator({key: 'settings.mcp.help.auth.title'})} body={settingsTranslator({key: 'settings.mcp.help.auth.body'})} />
                <Button mode="text" onPress={() => setHelpVisible(false)} testID="mcp-servers-help-dismiss">
                    {settingsTranslator({key: 'settings.mcp.help.dismiss'})}
                </Button>
            </ModalShell>
        </SettingsPage>
    );
}

const styles = StyleSheet.create({
    // 卡片之间的间距由 ListCard 自带（底部 8）；这里只给列表与顶栏、两侧的留白。
    list: {paddingTop: 8},
    rowMeta: {flexDirection: 'row', alignItems: 'center', gap: 8},
    helpPanel: {
        borderRadius: 16,
        width: '100%',
        paddingHorizontal: 20,
        paddingTop: 20,
        paddingBottom: 8,
    },
    helpTitle: {fontSize: 17, fontWeight: '600', marginBottom: 14},
    confirmBody: {fontSize: 14, lineHeight: 21, marginBottom: 8},
    confirmActions: {flexDirection: 'row', justifyContent: 'flex-end', gap: 4},
});
