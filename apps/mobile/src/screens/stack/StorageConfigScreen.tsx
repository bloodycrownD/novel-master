/**
 * 存储配置：存储空间概览、数据清理与数据库导入导出。
 * 云同步状态与拉取/推送在 CloudSyncStorageScreen，入口在「我的」页数据卡；
 * 云存储参数在 CloudSyncConfigScreen。
 *
 * 「存量数据迁移」指标卡已随第七轮退役整卡移除（v1.5.41：存量 blob 形态
 * 归一与 VFS 历史版本打包两个后台搬运任务退役，状态行与取值模块一并删除）。
 */
import React, {useCallback, useEffect, useState} from 'react';
import {Alert} from 'react-native';
import {useFocusEffect} from '@react-navigation/native';
import {RequestAbort} from '@novel-master/core/llm-protocol';
import {Number, STORAGE_BYTES} from '@novel-master/core/common';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {PreferenceMetricCard} from '@/ui/preference-row/PreferenceMetricCard';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceDangerRow} from '@/ui/preference-row/PreferenceDangerRow';
import {PreferenceRow} from '@/ui/preference-row/PreferenceRow';
import {useToast} from '@/shell/providers/ToastHost';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '../../i18n/core';
import {settingsTranslator} from '../../i18n/settings';
import {useNovelMaster} from '../../runtime/novel-master-context';
import {Services} from '@/lib/service/services';
import {agentActivity} from '../../lib/manager/agent-activity';

type BackupTask = 'export' | 'import';

// prettier-ignore
const CLEANUP_CONFIRM_TEXT = coreT({key: "ui.storage.cleanup_confirm"});
// prettier-ignore
const IMPORT_CONFIRM_TEXT = coreT({key: "ui.storage.import_confirm_mobile"});

export function StorageConfigScreen() {
    const {showToast} = useToast();
    const {retry} = useNovelMaster();
    const [dbBusy, setDbBusy] = useState(false);
    // 可取消的长任务仅覆盖备份导出/导入（backup("local")）；数据清理的
    // VACUUM 区段不可中断，spec 明确不提供取消按钮，故不纳入此状态。
    const [backupBusy, setBackupBusy] = useState<BackupTask | null>(null);
    const [backupCancelling, setBackupCancelling] = useState(false);
    const [agentActive, setAgentActive] = useState(false);
    const [dbFileBytes, setDbFileBytes] = useState<number | null>(null);
    const [dbReclaimBytes, setDbReclaimBytes] = useState<number | null>(null);

    const refreshMaintenanceStats = useCallback(async () => {
        const stats = await Services.get().storage.maintenance.getStats();
        // 统计仅用于展示（Agent 运行中会被守卫拒绝），失败静默占位；
        // 平台异常仍走 reject，由外层调用方的 .catch 收口。
        setDbFileBytes(stats.ok ? stats.value.fileBytes : null);
        setDbReclaimBytes(stats.ok ? stats.value.reclaimableBytes : null);
    }, []);

    // 备份导出/导入的任务级取消（Step 14）：service 注册的 key 固定
    // `backup("local")`；点击后先收起行，AbortError 由下方 catch 静默收尾。
    const handleCancelBackup = useCallback(() => {
        if (backupBusy == null || backupCancelling) {
            return;
        }
        setBackupCancelling(true);
        Services.get().storage.cancelBackup();
    }, [backupBusy, backupCancelling]);

    // `null → "—"` 是 UI 空值文案，留在调用侧；`Math.max(0, …)` 是历史口径
    // （旧实现的 KB 分支把负数夹到 0，库体积不会为负，纯防御）。
    const formatStorageBytes = (bytes: number | null): string => (bytes == null ? '—' : Number.formatBytes(Math.max(0, bytes), STORAGE_BYTES));

    useEffect(() => {
        setAgentActive(agentActivity.isActive());
        return agentActivity.subscribe(setAgentActive);
    }, []);

    // 刷新单通道：只挂 useFocusEffect（依赖 refreshMaintenanceStats）。
    const refreshStorageOnFocus = useCallback(() => {
        refreshMaintenanceStats().catch(() => undefined);
    }, [refreshMaintenanceStats]);
    useFocusEffect(refreshStorageOnFocus);

    // 清理入口文案：清理进行中最优先，其次智能体运行占用，否则可清理
    let cleanupValue: string;
    if (dbBusy) {
        cleanupValue = coreT({key: "ui.common.processing"});
    } else if (agentActive) {
        cleanupValue = coreT({key: "ui.cloud_sync.agent_busy_value"});
    } else {
        cleanupValue = coreT({key: "ui.storage.cleanup_action"});
    }

    const processingValue = coreT({key: "ui.common.processing"});

    return (
        <SettingsPage testID="storage-config">
            <PreferenceMetricCard
                title={coreT({key: "ui.storage.space_section"})}
                hint={coreT({key: "ui.storage.space_desc"})}
                metrics={[
                    {label: coreT({key: "ui.storage.db_size"}), value: formatStorageBytes(dbFileBytes)},
                    {label: coreT({key: "ui.storage.reclaimable"}), value: formatStorageBytes(dbReclaimBytes)},
                ]}
            />
            <PreferenceGroup>
                <PreferenceRow
                    testID="storage-cleanup"
                    accessibilityLabel={coreT({key: "ui.storage.cleanup_section"})}
                    icon="broom"
                    title={coreT({key: "ui.storage.cleanup_section"})}
                    value={cleanupValue}
                    onPress={() => {
                        if (dbBusy) {
                            return;
                        }
                        Alert.alert(coreT({key: "ui.storage.cleanup_section"}), CLEANUP_CONFIRM_TEXT, [
                            {text: coreT({key: "ui.common.cancel"}), style: 'cancel'},
                            {
                                text: coreT({key: "ui.storage.cleanup_start"}),
                                onPress: () => {
                                    setDbBusy(true);
                                    Services.get().storage.maintenance.run()
                                        .then(result => {
                                            if (!result.ok) {
                                                showToast(ToastMessage.toast(coreT({key: "ui.common.cleanup_failed"}), result.error), {kind: 'error'});
                                                return;
                                            }
                                            const before = formatStorageBytes(result.value.beforeBytes);
                                            const after = formatStorageBytes(result.value.afterBytes);
                                            showToast(coreT({key: "ui.storage.cleanup_done", params: {before, after}}), {kind: 'success'});
                                            refreshMaintenanceStats().catch(() => undefined);
                                        })
                                        .catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.cleanup_failed"}), err), {kind: 'error'}))
                                        .finally(() => setDbBusy(false));
                                },
                            },
                        ]);
                    }}
                />
                <PreferenceRow
                    testID="storage-export-db"
                    accessibilityLabel={coreT({key: "ui.storage.export_db"})}
                    icon="export"
                    title={coreT({key: "ui.storage.export_db"})}
                    value={dbBusy ? processingValue : coreT({key: "ui.storage.share_backup"})}
                    onPress={() => {
                        if (dbBusy) {
                            return;
                        }
                        setDbBusy(true);
                        setBackupBusy('export');
                        setBackupCancelling(false);
                        Services.get().storage.backup.exportViaPicker()
                            .then(result => {
                                if (result.ok && result.value === 'saved') {
                                    showToast(coreT({key: "ui.storage.export_db_done"}), {kind: 'success'});
                                }
                            })
                            .catch(err => {
                                // 取消是控制流不是失败：不弹错误 toast（与桌面 IPC_ABORTED 同口径）。
                                if (RequestAbort.isAbortLikeError(err)) {
                                    return;
                                }
                                showToast(ToastMessage.toast(coreT({key: "ui.common.export_failed"}), err), {kind: 'error'});
                            })
                            .finally(() => {
                                setBackupBusy(null);
                                setBackupCancelling(false);
                                setDbBusy(false);
                            });
                    }}
                />
                <PreferenceRow
                    testID="storage-export-logs"
                    accessibilityLabel={coreT({key: "ui.storage.export_logs"})}
                    icon="export"
                    title={coreT({key: "ui.storage.export_logs"})}
                    value={dbBusy ? processingValue : coreT({key: "ui.storage.share_logs"})}
                    onPress={() => {
                        if (dbBusy) {
                            return;
                        }
                        setDbBusy(true);
                        Services.get().storage.logExport.export()
                            .then(result => {
                                if (result === 'saved') {
                                    showToast(coreT({key: "ui.storage.logs_exported"}), {kind: 'success'});
                                }
                            })
                            .catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.export_failed"}), err), {kind: 'error'}))
                            .finally(() => setDbBusy(false));
                    }}
                />
                <PreferenceRow
                    testID="storage-import-db"
                    accessibilityLabel={coreT({key: "ui.storage.import_db"})}
                    icon="import"
                    title={coreT({key: "ui.storage.import_db"})}
                    value={dbBusy ? processingValue : coreT({key: "ui.storage.replace_all"})}
                    onPress={() => {
                        if (dbBusy) {
                            return;
                        }
                        Alert.alert(coreT({key: "ui.storage.import_db"}), IMPORT_CONFIRM_TEXT, [
                            {text: coreT({key: "ui.common.cancel"}), style: 'cancel'},
                            {
                                text: coreT({key: "ui.storage.continue_pick"}),
                                onPress: () => {
                                    setDbBusy(true);
                                    setBackupBusy('import');
                                    setBackupCancelling(false);
                                    Services.get().storage.backup.importViaPicker(retry)
                                        .then(result => {
                                            if (!result.ok) {
                                                showToast(ToastMessage.toast(coreT({key: "ui.common.import_failed"}), result.error), {kind: 'error'});
                                                return;
                                            }
                                            // 选择器取消是用户退出：库未换、不弹任何提示。
                                            if (result.value !== 'cancelled') {
                                                showToast(coreT({key: "ui.storage.reloading"}));
                                            }
                                        })
                                        .catch(err => {
                                            // 取消是控制流不是失败：不弹错误 toast（与桌面 IPC_ABORTED 同口径）。
                                            if (RequestAbort.isAbortLikeError(err)) {
                                                return;
                                            }
                                            showToast(ToastMessage.toast(coreT({key: "ui.common.import_failed"}), err), {kind: 'error'});
                                        })
                                        .finally(() => {
                                            setBackupBusy(null);
                                            setBackupCancelling(false);
                                            setDbBusy(false);
                                        });
                                },
                            },
                        ]);
                    }}
                />
                {backupBusy != null && !backupCancelling ? (
                    <PreferenceDangerRow testID="storage-cancel-backup" accessibilityLabel={settingsTranslator({key: 'settings.long_task.cancel'})} icon="x" title={settingsTranslator({key: 'settings.long_task.cancel'})} value={coreT({key: backupBusy === 'export' ? 'ui.storage.export_db' : 'ui.storage.import_db'})} onPress={handleCancelBackup} />
                ) : null}
            </PreferenceGroup>
        </SettingsPage>
    );
}
