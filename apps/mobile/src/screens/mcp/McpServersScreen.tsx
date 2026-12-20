/**
 * MCP 服务器列表页（spec mcp-support Step 14）：全部已配置服务器按
 * `await mcpService.queryByParams({})` 读到的列表动态渲染 + 行内启用开关；点击行进详情页，长按行进入多选
 * （顶栏「已选 N 项」+ 全选，删除在底部胶囊）；顶栏右侧「新建」与「?」帮助。
 * 单个服务器的删除入口在详情页顶栏。
 *
 * 工具清单落在服务器行里，仅由详情页「刷新工具」手动拉取；列表页不做任何连接、
 * 不展示连接状态。长说明收进标题栏「?」帮助弹窗（照 SearchEnginesScreen 先例）。
 */
import React, {useCallback, useState} from 'react';
import {RefreshControl, Text, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {McpServerDto} from '@novel-master/core/model/mcp';
import {HelpSection} from '@/ui/help-section/HelpSection';
import {HelpIcon} from '@/ui/icons/TabIcons';
import {ModalShell} from '@/ui/dialog/ModalShell';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {Button} from '@/ui/button/Button';
import {IconButton} from '@/ui/button/IconButton';
import {ListCard} from '@/ui/list-card/ListCard';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {PreferenceSwitch} from '@/ui/preference-row/PreferenceSwitch';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {McpDeleteConfirmDialog} from '@/components/mcp/McpDeleteConfirmDialog';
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

const EMPTY_ROWS: readonly McpServerDto[] = [];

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
            const read = await mcpService.queryByParams({});
            // nm-throw: keep — 本项目约定：fetcher 槽位以 throw 报失败；依赖方 = useFocusListReload 的 catch（收进 error 态，配重试）
            if (!read.ok) throw read.error;
            return read.value;
        }, [mcpService]),
        fallbackValue: EMPTY_ROWS,
    });

    const onRefresh = useCallback(() => {
        void reload();
    }, [reload]);

    const batchMode = (
        <BatchMode
            selection={batch}
            header={{
                showMenu: true,
                menuIcon: <HelpIcon color={tokens.primary} />,
                onMenu: () => setHelpVisible(true),
                action: <IconButton line="plus-square" tone="primary" testID="mcp-servers-create" accessibilityLabel={settingsTranslator({key: 'settings.mcp.detail.create_action'})} onPress={() => navigation.navigate('McpServerDetail', undefined)} />,
            }}
            allIds={rows.map(row => row.id)}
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
            // 每台服务器一张独立卡片（与服务商列表同款）；开关进行尾槽；多选态行尾换勾选框。
            <View style={styles.list} testID="mcp-servers-group">
                {rows.map(server => {
                    // 开关本身已表达启停态，副标题给描述（选填，可为空）。
                    const description = server.description.trim();
                    return (
                        <ListCard
                            key={server.id}
                            testID={`mcp-server-row-${server.id}`}
                            accessibilityLabel={server.id}
                            selected={batch.active && batch.isSelected(server.id)}
                            onPress={() => (batch.active ? batch.toggle(server.id) : navigation.navigate('McpServerDetail', {serverId: server.id}))}
                            onLongPress={() => batch.longPress(server.id)}
                            line="plug"
                            tintByName={server.id}
                            title={server.id}
                            subtitle={description}
                            trailing={
                                batch.active ? (
                                    <BatchCheckbox checked={batch.isSelected(server.id)} onToggle={() => batch.toggle(server.id)} accessibilityLabel={server.id} testID={`mcp-server-check-${server.id}`} />
                                ) : (
                                    <PreferenceSwitch
                                        testID={`mcp-server-switch-${server.id}`}
                                        accessibilityLabel={server.id}
                                        value={server.enabled}
                                        disabled={deleting || toggling != null}
                                        onChange={async next => {
                                            // 行开关：乐观翻转 + 失败回滚同一行；toggling 互斥保证同刻只有一行写库在途，在途时全部行开关禁用（呈 disabled 而非静默吞点击）。
                                            if (toggling != null) {
                                                return;
                                            }
                                            setToggling(server.id);
                                            setRows(current => current.map(row => (row.id === server.id ? {...row, enabled: next} : row)));
                                            try {
                                                const updated = await mcpService.updateByParams({id: server.id, enabled: next, updatedAtMs: Date.now()});
                                                if (!updated.ok) {
                                                    setRows(current => current.map(row => (row.id === server.id ? {...row, enabled: !next} : row)));
                                                    showToast(ToastMessage.toast(settingsTranslator({key: 'settings.mcp.toast.toggle_failed.mobile'}), updated.error), {kind: 'error'});
                                                    return;
                                                }
                                            } catch (cause) {
                                                setRows(current => current.map(row => (row.id === server.id ? {...row, enabled: !next} : row)));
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
            {/* 使用说明弹窗：开关 / 认证（只讲事实的两段），无输入不避键盘。 */}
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
