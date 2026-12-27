/**
 * 文件历史屏（变更点 38 / Step 15）：按绝对路径列版本序列与单文件还原。
 *
 * - 数据源 Container.get('fileHistoryService').listHistory（core FileHistory：创建序即时间序，
 *   相邻同 content_hash 已合并、墓碑参与序列）；还原走 restoreToVersion
 *   （restore 写入追加一条历史，消息与检查点不受影响）。
 * - 入口：文件编辑屏顶部工具栏「文件历史」（当前打开文件的路径）。
 * - 手动验收口径（prd.md:232-233）：打开历史 → 按时间列出 → 还原一次。
 */
import React, {useCallback, useEffect, useState} from 'react';
import {ActivityIndicator, FlatList, Pressable, Text, View} from 'react-native';
import {useRoute, type RouteProp} from '@react-navigation/native';
import type {FileHistoryEntry} from '@novel-master/core/model/vfs';
import {VfsRoots} from '@novel-master/core/model/vfs';
import {Path} from '@novel-master/core/common';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {Container} from '@/lib/container';
import {ToastMessage} from '@/lib/errors/toast-message';
import {FormatError} from '@/lib/errors/format-error';
import {coreT} from '@/lib/utils/i18n/core';
import {useTheme} from '@/ui/theme/ThemeContext';
import {useToast, type ToastContextValue} from '@/ui/toast/toast-context';
import {AppConfirm} from '@/lib/app-confirm';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {fileHistoryStyles as styles} from '@/styles/screens/files/FileHistoryScreen.styles';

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

/** 还原文件历史版本：还原成 toast 新版本号并刷新列表，finally 复位 restoring；异常交 .catch toast。 */
// nm-style: keep-public — 还原动作含 setRestoring try/finally + toast/reload 收口，confirmRestore 的 .then 回调内联会把它埋进确认链。
async function restoreHistoryVersion(path: string, version: string, setRestoring: (restoring: boolean) => void, reload: () => Promise<void>, showToast: ToastContextValue['showToast']): Promise<void> {
    setRestoring(true);
    try {
        const restored = await Container.get('fileHistoryService').restoreToVersion(path, version);
        if (!restored.ok) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), restored.error));
            return;
        }
        showToast(coreT({key: "ui.vfs.file_history_restored", params: {version: restored.value.restoredVersion}}));
        await reload();
    } finally {
        setRestoring(false);
    }
}

export function FileHistoryScreen() {
    const {tokens} = useTheme();
    const {showToast} = useToast();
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
            const listed = await Container.get('fileHistoryService').listHistory(path);
            if (!listed.ok) {
                setLoadError(FormatError.format(listed.error));
                setEntries(null);
                return;
            }
            setEntries(listed.value);
        } finally {
            setLoading(false);
        }
    }, [path]);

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
                restoreHistoryVersion(path, entry.version, setRestoring, reload, showToast).catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), err)));
            });
        },
        [path, displayPath, showToast, reload],
    );

    const renderItem = ({item}: {item: FileHistoryEntry}) => {
        const sourceLabel = coreT({key: SOURCE_LABEL_KEYS[item.source]});
        return (
            <View style={styles.row} testID={`file-history-row-${item.version}`}>
                <View style={styles.rowMain}>
                    <Text style={styles.rowVersion}>
                        #{item.version}
                    </Text>
                    <Text style={styles.rowMeta} numberOfLines={1}>
                        {new Date(item.mtimeMs).toLocaleString('zh-CN', {year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'})} · {sourceLabel}
                    </Text>
                </View>
                <View style={styles.rowTail}>
                    {item.status === 'deleted' ? (
                        <Text style={styles.tag('deleted')}>{coreT({key: "ui.vfs.file_history_deleted"})}</Text>
                    ) : null}
                    {item.isCurrent ? <Text style={styles.tag('current')}>{coreT({key: "ui.vfs.file_history_current"})}</Text> : null}
                    {restoring ? (
                        <ActivityIndicator size="small" color={tokens.primary} />
                    ) : (
                        <Pressable
                            testID={`file-history-restore-${item.version}`}
                            role="button"
                            accessibilityLabel={coreT({key: "ui.vfs.file_history_restore"})}
                            hitSlop={8}
                            onPress={() => confirmRestore(item)}
                            style={styles.restoreBtn}
                        >
                            <Text style={styles.restoreText}>{coreT({key: "ui.vfs.file_history_restore"})}</Text>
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
        <View style={styles.root}>
            <Text style={styles.pathHeader} numberOfLines={1} ellipsizeMode="middle">
                {coreT({key: "ui.vfs.file_history_title", params: {path: displayPath}})}
            </Text>
            {body}
        </View>
    );
}
