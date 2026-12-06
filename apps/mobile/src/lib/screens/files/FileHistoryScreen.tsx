/**
 * 文件历史屏（变更点 38 / Step 15）：按绝对路径列版本序列与单文件还原。
 *
 * - 数据源 FileHistoryService.list（core FileHistory：version 升序即时间序，
 *   相邻同 content_hash 已合并、墓碑参与序列）；还原走 restoreToVersion
 *   （restore 写入追加一条历史，消息与检查点不受影响）。
 * - 入口：文件浏览器条目菜单「历史」（宿主注入 onOpenFileHistory 后导航至此）。
 * - 手动验收口径（prd.md:232-233）：打开历史 → 按时间列出 → 还原一次。
 */
import React, {useCallback, useEffect, useState} from 'react';
import {ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View} from 'react-native';
import {useRoute, type RouteProp} from '@react-navigation/native';
import type {FileHistoryEntry} from '@novel-master/core/vfs';
import {VfsRoots} from '@novel-master/core/vfs';
import {Path} from '@novel-master/core/common';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {FileHistoryService} from '@/lib/service/files/file-history.service';
import {ToastMessage} from '@/lib/errors/toast-message';
import {FormatError} from '@/lib/errors/format-error';
import {coreT} from '@/i18n/core';
import {useTheme} from '@/ui/theme/ThemeContext';
import {useToast} from '@/ui/toast/toast-context';
import {useRuntime} from '@/lib/components/app/useRuntime';
import {AppConfirm} from '@/lib/app-confirm';
import type {RootStackParamList} from '@/lib/hooks/common/types';

type HistoryRoute = RouteProp<RootStackParamList, 'FileHistory'>;

/** source 枚举 → 文案 key 表（core i18n 的 file_history_source_* 系列）。 */
const SOURCE_LABEL_KEYS = {
    agent: 'ui.vfs.file_history_source_agent',
    user: 'ui.vfs.file_history_source_user',
    import: 'ui.vfs.file_history_source_import',
    rename: 'ui.vfs.file_history_source_rename',
    rollback: 'ui.vfs.file_history_source_rollback',
    restore: 'ui.vfs.file_history_source_restore',
    system: 'ui.vfs.file_history_source_system',
} as const;

export function FileHistoryScreen() {
    const {tokens} = useTheme();
    const {showToast} = useToast();
    const runtime = useRuntime();
    const {path} = useRoute<HistoryRoute>().params;
    // 展示路径不露内部段：按归属根换相对路径（核心层单源），不属于任何业务根
    // （含根自身）时回退显示文件名。跳转与还原仍用绝对路径。
    const displayPath = VfsRoots.relativeToOwningRoot(path) ?? Path.basename(path);
    const [entries, setEntries] = useState<readonly FileHistoryEntry[] | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [restoring, setRestoring] = useState(false);

    const reload = useCallback(async () => {
        setLoading(true);
        setLoadError(null);
        try {
            const listed = await FileHistoryService.list({runtime, path});
            if (!listed.ok) {
                setLoadError(FormatError.format(listed.error));
                setEntries(null);
                return;
            }
            setEntries(listed.value);
        } finally {
            setLoading(false);
        }
    }, [runtime, path]);

    // 首次进屏加载一次；还原成功后由 confirmRestore 再 reload 刷新。
    useEffect(() => {
        reload().catch(() => undefined);
    }, [reload]);

    const confirmRestore = useCallback(
        (entry: FileHistoryEntry) => {
            void AppConfirm.confirm({title: coreT({key: "ui.vfs.file_history_restore_confirm_title"}), message: coreT({key: "ui.vfs.file_history_restore_confirm", params: {path: displayPath, version: entry.version}}), cancel: {label: coreT({key: "ui.common.cancel"})}, confirm: {label: coreT({key: "ui.vfs.file_history_restore"})}}).then(picked => {
                if (picked !== 'confirm') {
                    return;
                }
                (async () => {
                    setRestoring(true);
                    try {
                        const restored = await FileHistoryService.restoreToVersion({runtime, path, version: entry.version});
                        if (!restored.ok) {
                            showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), restored.error));
                            return;
                        }
                        showToast(coreT({key: "ui.vfs.file_history_restored", params: {version: restored.value.restoredVersion}}));
                        await reload();
                    } finally {
                        setRestoring(false);
                    }
                })().catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), err)));
            });
        },
        [runtime, path, displayPath, showToast, reload],
    );

    const renderItem = ({item}: {item: FileHistoryEntry}) => {
        const sourceLabel = coreT({key: SOURCE_LABEL_KEYS[item.source]});
        return (
            <View style={[styles.row, {borderBottomColor: tokens.border}]} testID={`file-history-row-${item.version}`}>
                <View style={styles.rowMain}>
                    <Text style={[styles.rowVersion, {color: tokens.text}]}>
                        #{item.version}
                    </Text>
                    <Text style={[styles.rowMeta, {color: tokens.textSecondary}]} numberOfLines={1}>
                        {new Date(item.mtimeMs).toLocaleString('zh-CN', {year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'})} · {sourceLabel}
                    </Text>
                </View>
                <View style={styles.rowTail}>
                    {item.status === 'deleted' ? (
                        <Text style={[styles.tag, {color: tokens.danger, borderColor: tokens.danger}]}>{coreT({key: "ui.vfs.file_history_deleted"})}</Text>
                    ) : null}
                    {item.isCurrent ? <Text style={[styles.tag, {color: tokens.primary, borderColor: tokens.primary}]}>{coreT({key: "ui.vfs.file_history_current"})}</Text> : null}
                    {restoring ? (
                        <ActivityIndicator size="small" color={tokens.primary} />
                    ) : (
                        <Pressable
                            testID={`file-history-restore-${item.version}`}
                            role="button"
                            accessibilityLabel={coreT({key: "ui.vfs.file_history_restore"})}
                            hitSlop={8}
                            onPress={() => confirmRestore(item)}
                            style={[styles.restoreBtn, {borderColor: tokens.border}]}
                        >
                            <Text style={[styles.restoreText, {color: tokens.primary}]}>{coreT({key: "ui.vfs.file_history_restore"})}</Text>
                        </Pressable>
                    )}
                </View>
            </View>
        );
    };

    let body: React.ReactNode;
    if (loading && entries == null) {
        body = (
            <View style={styles.center}>
                <ActivityIndicator color={tokens.primary} />
            </View>
        );
    } else if (loadError != null) {
        body = <ListStateView kind="error" testID="file-history-state" message={`${coreT({key: "ui.vfs.file_history_load_failed"})}：${loadError}`} actionLabel={coreT({key: "ui.common.retry"})} onAction={() => { reload().catch(() => undefined); }} />;
    } else if (entries != null && entries.length === 0) {
        body = <ListStateView kind="empty" testID="file-history-state" message={coreT({key: "ui.vfs.file_history_empty"})} />;
    } else {
        body = (
            <FlatList
                data={entries ?? []}
                keyExtractor={item => String(item.version)}
                renderItem={renderItem}
                contentContainerStyle={styles.listContent}
            />
        );
    }

    return (
        <View style={[styles.root, {backgroundColor: tokens.background}]}>
            <Text style={[styles.pathHeader, {color: tokens.textSecondary}]} numberOfLines={1} ellipsizeMode="middle">
                {coreT({key: "ui.vfs.file_history_title", params: {path: displayPath}})}
            </Text>
            {body}
        </View>
    );
}

const styles = StyleSheet.create({
    root: {flex: 1},
    pathHeader: {fontSize: 12, paddingHorizontal: 16, paddingVertical: 8},
    center: {flex: 1, justifyContent: 'center', alignItems: 'center'},
    listContent: {paddingHorizontal: 16, paddingBottom: 24},
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingVertical: 12,
        borderBottomWidth: StyleSheet.hairlineWidth,
    },
    rowMain: {flex: 1, gap: 2},
    rowVersion: {fontSize: 14, fontWeight: '600'},
    rowMeta: {fontSize: 12},
    restoreText: {fontSize: 13},
    rowTail: {flexDirection: 'row', alignItems: 'center', gap: 6},
    tag: {
        fontSize: 11,
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 4,
        paddingHorizontal: 5,
        paddingVertical: 1,
        overflow: 'hidden',
    },
    restoreBtn: {
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 8,
        paddingHorizontal: 10,
        paddingVertical: 4,
    },
});
