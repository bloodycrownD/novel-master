/**
 * MCP 服务器列表页（spec mcp-support Step 14）：全部已配置服务器按
 * `mcpService.listServersSync()` 动态渲染 + 行内启用开关；点击行进详情页，长按行进入多选
 * （顶栏「已选 N 项」+ 全选，删除在底部胶囊）；顶栏右侧「新建」与「?」帮助。
 * 单个服务器的删除入口在详情页顶栏。
 *
 * 状态标签读 `mcpService.serverStatuses()`（spec §五：server 级状态唯一读取面），
 * 有已连接 / 连接中 / 已断开 / 未连接四态；server 带失败时副标题直显
 * `failure.detail` 原文（不自写文案）。进列表页对 pending / disconnected 的
 * 服务器经 `connectUnconnected()` 自动补一轮连接（每次进入只一轮，发起后不等、
 * 立即与结束后各重读一次状态；已连接 / 连接中 / 已失败不动），下拉刷新按重新
 * 进入处理会再发起一轮。长说明收进标题栏「?」帮助弹窗（照 SearchEnginesScreen 先例）。
 */
import React, {useCallback, useRef, useState} from 'react';
import {RefreshControl, Text, View} from 'react-native';
import {useFocusEffect, useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {McpServer, McpServerStatus} from '@novel-master/core/model/mcp';
import {HelpSection} from '@/ui/help-section/HelpSection';
import {HelpIcon} from '@/ui/icons/TabIcons';
import {ModalShell} from '@/ui/dialog/ModalShell';
import {Badge} from '@/ui/badge/Badge';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {Button} from '@/ui/button/Button';
import {IconButton} from '@/ui/button/IconButton';
import {ListCard} from '@/ui/list-card/ListCard';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {PreferenceSwitch} from '@/ui/preference-row/PreferenceSwitch';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {McpDeleteConfirmDialog} from '@/components/mcp/McpDeleteConfirmDialog';
import {McpStatusLabel} from '@/lib/logic/mcp/mcp-status-label';
import {AppLog} from '@/lib/utils/app-log';
import {BatchMode, useBatchModeBottomInset} from '@/components/batch/BatchMode';
import {useDismissOverlaysOnBlur} from '@/lib/hooks/common/useDismissOverlaysOnBlur';
import {useFocusListReload} from '@/lib/hooks/common/useFocusListReload';
import {useBatchSelection} from '@/lib/hooks/vfs/use-batch-selection';
import {Container} from '@/lib/container';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {useTheme} from '@/ui/theme/ThemeContext';
import {useToast, type ToastContextValue} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/lib/utils/i18n/core';
import {settingsTranslator} from '@/lib/utils/i18n/settings';
import {mcpServersStyles as styles} from '@/styles/screens/mcp/McpServersScreen.styles';

type Nav = NativeStackNavigationProp<RootStackParamList>;

/** 列表行：服务器行 × 连接状态（status 缺失时按 pending 兜底）。 */
interface McpServerRow {
    readonly server: McpServer;
    readonly status: McpServerStatus;
}

const EMPTY_ROWS: readonly McpServerRow[] = [];
const log = AppLog.create('mcp.servers');

/** 确认后批量删除 MCP 服务器：逐个删（中途失败即停，已删不回滚），finally 清空待删与 deleting 并重读列表。 */
async function removeMcpServersConfirmed(ids: readonly string[], batch: {exit: () => void}, ui: {setPendingDeleteIds: (ids: readonly string[]) => void; setDeleting: (deleting: boolean) => void}, reload: (options?: {silent?: boolean}) => Promise<unknown>, showToast: ToastContextValue['showToast']): Promise<void> {
    try {
        for (const id of ids) {
            const removed = await Container.get('mcpService').deleteById(id);
            if (!removed.ok) {
                showToast(ToastMessage.toast(settingsTranslator({key: 'settings.mcp.toast.delete_failed.mobile'}), removed.error), {kind: 'error'});
                return;
            }
        }
        showToast(settingsTranslator({key: 'settings.mcp.toast.deleted'}), {kind: 'success'});
        batch.exit();
    } catch (cause) {
        showToast(ToastMessage.toast(settingsTranslator({key: 'settings.mcp.toast.delete_failed.mobile'}), cause), {kind: 'error'});
    } finally {
        ui.setPendingDeleteIds([]);
        ui.setDeleting(false);
        await reload({silent: true});
    }
}

export function McpServersScreen() {
    const {tokens} = useTheme();
    const {showToast} = useToast();
    const mcpService = Container.get('mcpService');
    const navigation = useNavigation<Nav>();
    /** 行开关写库进行中的 server id（互斥连点；在途时禁用全部行开关，与 deleting 同口径）。 */
    const [toggling, setToggling] = useState<string | undefined>();
    /** 待确认删除的 server（空数组 = 弹窗收起）。 */
    const [pendingDeleteIds, setPendingDeleteIds] = useState<readonly string[]>([]);
    /** 删除写库进行中。 */
    const [deleting, setDeleting] = useState(false);
    /** 使用说明弹窗开关（标题栏「?」按钮）。 */
    const [helpVisible, setHelpVisible] = useState(false);
    const batch = useBatchSelection();

    const dismissAllOverlays = useCallback(() => {
        setHelpVisible(false);
        setPendingDeleteIds([]);
    }, []);

    useDismissOverlaysOnBlur(dismissAllOverlays);

    // 顶栏与多选态整套交给 BatchMode：普通态灰底 + 右侧「新建」与「?」帮助并排；
    // 多选态顶栏换「已选 N 项」+ 全选、返回键退出，删除在底部胶囊。

    const {rows, loading, error, reload, setRows} = useFocusListReload({
        fetcher: useCallback(async () => {
            const read = await mcpService.reload();
            // nm-throw: keep — 本项目约定：fetcher 槽位以 throw 报失败；依赖方 = useFocusListReload 的 catch（收进 error 态，配重试）
            if (!read.ok) throw read.error;
            const statuses = new Map(mcpService.serverStatuses().map(status => [status.serverId, status]));
            return mcpService.listServersSync().map(server => ({server, status: statuses.get(server.id) ?? {serverId: server.id, state: 'pending' as const}}));
        }, [mcpService]),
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
        const round = mcpService.connectUnconnected();
        void reload({silent: true});
        void round.finally(() => {
            void reload({silent: true});
        });
    }, [mcpService, reload]);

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
            const status = mcpService.serverStatuses().find(candidate => candidate.serverId === serverId);
            if (status != null) setRows(current => current.map(row => (row.server.id === serverId ? {server: row.server, status} : row)));
        };
        // 业务失败不走 reject（由状态标签与副标题直显）；这里只会接到「服务器不在配置里」这类编程错误，留一条日志，不静默吞掉。
        const done = mcpService.connect(serverId).catch((error: unknown) => {
            log.warn(`MCP 行开关连接意外中止: ${serverId} ${String(error)}`);
        });
        syncRow();
        void done.finally(syncRow);
    };

    const batchMode = (
        <BatchMode
            selection={batch}
            header={{
                showMenu: true,
                menuIcon: <HelpIcon color={tokens.primary} />,
                onMenu: () => setHelpVisible(true),
                action: <IconButton line="plus-square" tone="primary" testID="mcp-servers-create" accessibilityLabel={settingsTranslator({key: 'settings.mcp.detail.create_action'})} onPress={() => navigation.navigate('McpServerDetail', undefined)} />,
            }}
            allIds={rows.map(row => row.server.id)}
            actions={[{key: 'delete', label: settingsTranslator({key: 'settings.mcp.list.menu.delete'}), line: 'trash', danger: true, onPress: () => setPendingDeleteIds(Array.from(batch.selectedIds))}]}
            testIDPrefix="mcp-servers-batch"
            top="stack-header"
        />
    );
    const batchInset = useBatchModeBottomInset(batch.active);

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
            // 每台服务器一张独立卡片（与服务商列表同款）；状态标签放徽标位，开关进行尾槽；多选态行尾换勾选框。
            <View style={styles.list} testID="mcp-servers-group">
                {rows.map(item => {
                    // 开关本身已表达启停态，副标题给描述（选填，可为空）；有失败时直显 failure.detail 原文（core 事实提示，不自写文案）。
                    const description = item.server.description.trim();
                    const failureText = item.status.failure?.detail ?? null;
                    const subtitle = [description.length > 0 ? description : null, failureText].filter(part => part != null).join(' · ');
                    const statusLabel = settingsTranslator({key: McpStatusLabel.key(item.status)});
                    return (
                        <ListCard
                            key={item.server.id}
                            testID={`mcp-server-row-${item.server.id}`}
                            accessibilityLabel={item.server.id}
                            selected={batch.active && batch.isSelected(item.server.id)}
                            onPress={() => (batch.active ? batch.toggle(item.server.id) : navigation.navigate('McpServerDetail', {serverId: item.server.id}))}
                            onLongPress={() => batch.longPress(item.server.id)}
                            line="plug"
                            tintByName={item.server.id}
                            title={item.server.id}
                            subtitle={subtitle}
                            badges={
                                // 已连接用主题色档，其余中性档（徽标没有成功色档）；失败原文进副标题与详情页。
                                <Badge tone={item.status.state === 'ready' ? 'primary' : 'neutral'} variant="soft" testID={`mcp-server-status-${item.server.id}`}>
                                    {statusLabel}
                                </Badge>
                            }
                            badgesOnSubtitle
                            trailing={
                                batch.active ? (
                                    <BatchCheckbox checked={batch.isSelected(item.server.id)} onToggle={() => batch.toggle(item.server.id)} accessibilityLabel={item.server.id} testID={`mcp-server-check-${item.server.id}`} />
                                ) : (
                                    <PreferenceSwitch
                                        testID={`mcp-server-switch-${item.server.id}`}
                                        accessibilityLabel={item.server.id}
                                        value={item.server.enabled}
                                        disabled={deleting || toggling != null || item.status.state === 'connecting'}
                                        onChange={async next => {
                                            // 行开关：乐观翻转 + 失败回滚同一行；toggling 互斥保证同刻只有一行写库在途，在途时全部行开关禁用（呈 disabled 而非静默吞点击）。
                                            if (toggling != null) {
                                                return;
                                            }
                                            setToggling(item.server.id);
                                            setRows(current => current.map(row => (row.server.id === item.server.id ? {server: {...row.server, enabled: next}, status: row.status} : row)));
                                            try {
                                                const updated = await mcpService.updateByParams({id: item.server.id, enabled: next, updatedAtMs: Date.now()});
                                                if (!updated.ok) {
                                                    setRows(current => current.map(row => (row.server.id === item.server.id ? {server: {...row.server, enabled: !next}, status: row.status} : row)));
                                                    showToast(ToastMessage.toast(settingsTranslator({key: 'settings.mcp.toast.toggle_failed.mobile'}), updated.error), {kind: 'error'});
                                                    return;
                                                }
                                                if (next) connectRow(item.server.id);
                                            } catch (cause) {
                                                setRows(current => current.map(row => (row.server.id === item.server.id ? {server: {...row.server, enabled: !next}, status: row.status} : row)));
                                                showToast(ToastMessage.toast(settingsTranslator({key: 'settings.mcp.toast.toggle_failed.mobile'}), cause), {kind: 'error'});
                                            } finally {
                                                setToggling(undefined);
                                            }
                                        }}
                                    />
                                )
                            }
                        />
                    );
                })}
            </View>
        );
    }

    return (
        <>
        <SettingsPage testID="mcp-servers" bottomInset={batchInset} refreshControl={<RefreshControl refreshing={loading} onRefresh={onRefresh} />}>
            {bodyNode}
            {/* 删除确认：配置与保存的密钥（bearer / headers / oauth）一并清除，不可撤销；逐个删除，中途失败即停（已删的不回滚），结束后退出多选并重读。 */}
            <McpDeleteConfirmDialog
                ids={pendingDeleteIds}
                deleting={deleting}
                onCancel={() => setPendingDeleteIds([])}
                testIDPrefix="mcp-servers-delete"
                onConfirm={() => {
                    if (pendingDeleteIds.length === 0 || deleting) {
                        return;
                    }
                    setDeleting(true);
                    void removeMcpServersConfirmed(pendingDeleteIds, batch, {setPendingDeleteIds, setDeleting}, reload, showToast);
                }}
            />
            {/* 使用说明弹窗：开关 / 认证（只讲事实的两段；失败原文已由状态位置直显，不再收录入口说明），无输入不避键盘。 */}
            <ModalShell visible={helpVisible} onClose={() => setHelpVisible(false)} variant="center" animationType="fade" panelStyle={styles.helpPanel}>
                <Text style={styles.helpTitle}>{coreT({key: 'ui.nav.mcp_servers'})}</Text>
                <HelpSection title={settingsTranslator({key: 'settings.mcp.help.toggle.title'})} body={settingsTranslator({key: 'settings.mcp.help.toggle.body'})} />
                <HelpSection title={settingsTranslator({key: 'settings.mcp.help.auth.title'})} body={settingsTranslator({key: 'settings.mcp.help.auth.body'})} />
                <Button mode="text" onPress={() => setHelpVisible(false)} testID="mcp-servers-help-dismiss">
                {settingsTranslator({key: 'settings.mcp.help.dismiss'})}
            </Button>
            </ModalShell>
        </SettingsPage>
        {batchMode}
        </>
    );
}
