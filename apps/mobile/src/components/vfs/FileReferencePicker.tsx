/**
 * 只读文件/目录选择器（at-ref）：层级浏览 + 多选文件与目录，产出 @path token
 * （ChatComposer / PromptEditor 的 @ 选择器）。
 * 批量移动的目标目录选择已改走独立选择页（VfsMoveTarget + VfsFileManager 的
 * 选择模式），本组件不再有 pick-directory 分支。
 */
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View} from 'react-native';
import type {WorkplaceListRow} from '@novel-master/core/workplace';
import {VfsRoots} from '@novel-master/core/vfs';
import {AppModal} from '@/ui/dialog/AppModal';
import {coreT} from '@/i18n/core';
import {useTheme} from '@/ui/theme/ThemeContext';
import {FormatError} from '@/lib/errors/format-error';
import {useRuntime} from '@/components/app/useRuntime';
import {VfsRowMapper, parentLogicalPath} from '@/lib/common/vfs-row-mapper';
import {composerAtPath} from '@/lib/logic/chat/composer-at-path';

type Props = {
    visible: boolean;
    projectId: string;
    sessionId: string;
    onClose: () => void;
    /** 确认后插入正文的 `@path` token（目录带尾 `/`）。 */
    onConfirm: (atPathTokens: string[]) => void;
};

export {composerAtPath};

// 偏离登记：文件名 FileReferencePicker 与组件同名，tsx helper namespace 不得撞组件名，
// 按内容主体（picker 子行过滤）起名 PickerRows；成员名不含完整主体词干，保留全名。
export namespace PickerRows {
    /** 当前目录下的直子行（不含 cwd 自身；目录与文件均显示，含隐藏文件）。 */
    export function listPickerChildRows(rows: readonly WorkplaceListRow[], currentPath: string): WorkplaceListRow[] {
        return rows.filter(r => VfsRowMapper.isDirectChild(currentPath, r.path));
    }

    export function toggleInSet(prev: Set<string>, path: string): Set<string> {
        const next = new Set(prev);
        if (next.has(path)) {
            next.delete(path);
        } else {
            next.add(path);
        }
        return next;
    }
}

export function FileReferencePicker(props: Props) {
    const {visible, onClose} = props;
    const {tokens} = useTheme();
    const runtime = useRuntime();
    const [rows, setRows] = useState<WorkplaceListRow[]>([]);
    const [currentPath, setCurrentPath] = useState('/');
    const [selectedFiles, setSelectedFiles] = useState<Set<string>>(new Set());
    const [selectedDirs, setSelectedDirs] = useState<Set<string>>(new Set());
    const [error, setError] = useState<string | undefined>();
    const [loading, setLoading] = useState(false);

    // 会话 at-ref 的工作区根按业务编号经核心层 VfsRoots 取（「编号 ↔ 路径」单源）。
    const workplaceRoot: string = VfsRoots.sessionWorkplace(props.projectId, props.sessionId);

    const load = useCallback(async () => {
        setLoading(true);
        setError(undefined);
        try {
            const wt = runtime.workplace(workplaceRoot);
            const built = await wt.buildListRows();
            // 已知失败走 Result 收口（错误通道迁移四期）；未知异常仍走异常通道。
            if (built.ok) {
                setRows(built.value);
            } else {
                setError(FormatError.format(built.error));
                setRows([]);
            }
        } catch (err) {
            setError(FormatError.format(err));
            setRows([]);
        } finally {
            setLoading(false);
        }
    }, [runtime, workplaceRoot]);

    useEffect(() => {
        if (!visible) {
            return;
        }
        // 打开时重置 cwd（工作区根）与选中集；仅依赖 visible/根，避免 load 引用抖动导致死循环
        setCurrentPath(workplaceRoot);
        setSelectedFiles(new Set());
        setSelectedDirs(new Set());
        void load();
        // eslint-disable-next-line react-hooks/exhaustive-deps -- 打开瞬时拉一次列表
    }, [visible, workplaceRoot]);

    const visibleRows = useMemo(() => PickerRows.listPickerChildRows(rows, currentPath), [rows, currentPath]);

    const parentPath = parentLogicalPath(currentPath);
    // 上翻止点：parent 是工作区根自身或其子路径才允许（不越出浏览边界子树）。
    const canGoUp = parentPath != null && parentPath.startsWith(workplaceRoot);
    const canConfirm = selectedFiles.size > 0 || selectedDirs.size > 0;
    const currentDirSelected = selectedDirs.has(currentPath);

    const selectCurrentDir = () => {
        setSelectedDirs(prev => PickerRows.toggleInSet(prev, currentPath));
    };

    const toggleFile = (filePath: string) => {
        setSelectedFiles(prev => PickerRows.toggleInSet(prev, filePath));
    };

    const handleConfirm = () => {
        const tokens = composerAtPath.tokensFromPickerSelection(selectedDirs, selectedFiles);
        if (!tokens.ok) {
            setError(FormatError.format(tokens.error));
            return;
        }
        props.onConfirm(tokens.value);
        onClose();
    };

    // 目录引用模式按当前目录是否已选切换文案。
    const selectDirLabel = currentDirSelected ? coreT({key: 'ui.chat.deselect_current_folder'}) : coreT({key: 'ui.chat.select_current_folder'});

    return (
        <AppModal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
            <View style={styles.overlay}>
                <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
                <View style={[styles.panel, {backgroundColor: tokens.surface}]}>
                    <Text style={[styles.title, {color: tokens.text}]}>{coreT({key: 'ui.chat.reference_files'})}</Text>
                    <Text style={{color: tokens.textSecondary, marginBottom: 8}}>{coreT({key: 'ui.chat.file_ref_hint'})}</Text>
                    <View style={styles.navBar}>
                        <Text style={[styles.cwd, {color: tokens.text}]} numberOfLines={1} testID="file-ref-cwd">
                            {currentPath}
                        </Text>
                        <Pressable
                            disabled={!canGoUp}
                            onPress={() => {
                                if (parentPath != null) {
                                    setCurrentPath(parentPath);
                                }
                            }}
                            style={styles.navBtn}
                            testID="file-ref-go-up"
                        >
                            <Text
                                style={{
                                    color: canGoUp ? tokens.primary : tokens.textSecondary,
                                }}
                            >
                                {coreT({key: 'ui.chat.parent_dir'})}
                            </Text>
                        </Pressable>
                        <Pressable onPress={selectCurrentDir} style={styles.navBtn} testID="file-ref-select-cwd">
                            <Text
                                style={{
                                    color: tokens.primary,
                                }}
                            >
                                {selectDirLabel}
                            </Text>
                        </Pressable>
                    </View>
                    {error ? <Text style={{color: tokens.danger, marginBottom: 8}}>{error}</Text> : null}
                    {loading ? (
                        <ActivityIndicator color={tokens.primary} />
                    ) : (
                        <FlatList
                            data={visibleRows}
                            keyExtractor={item => `${item.kind}:${item.path}`}
                            style={styles.list}
                            renderItem={({item}) => {
                                const pathParts = item.path.split('/').filter(Boolean);
                                const label = pathParts[pathParts.length - 1] ?? item.path;
                                if (item.kind === 'dir') {
                                    const checked = selectedDirs.has(item.path);
                                    return (
                                        <View style={styles.row} testID={`file-ref-dir-${item.path}`}>
                                            <Pressable
                                                onPress={() => setSelectedDirs(prev => PickerRows.toggleInSet(prev, item.path))}
                                                style={styles.checkHit}
                                                testID={`file-ref-dir-check-${item.path}`}
                                                accessibilityLabel={coreT({key: 'ui.chat.pick_dir_aria', params: {label}})}
                                            >
                                                <Text style={{color: tokens.text}}>{checked ? '☑' : '☐'}</Text>
                                            </Pressable>
                                            <Pressable style={styles.rowBody} onPress={() => setCurrentPath(item.path)} testID={`file-ref-dir-enter-${item.path}`} accessibilityLabel={coreT({key: 'ui.chat.enter_dir_aria', params: {label}})}>
                                                <Text
                                                    style={{
                                                        color: tokens.text,
                                                        flex: 1,
                                                    }}
                                                >
                                                    📁 {label}
                                                </Text>
                                                <Text style={{color: tokens.textSecondary}}>›</Text>
                                            </Pressable>
                                        </View>
                                    );
                                }
                                const checked = selectedFiles.has(item.path);
                                return (
                                    <View style={styles.row} testID={`file-ref-file-row-${item.path}`}>
                                        <Pressable onPress={() => toggleFile(item.path)} style={styles.checkHit} testID={`file-ref-file-${item.path}`} accessibilityLabel={coreT({key: 'ui.chat.pick_file_aria', params: {label}})}>
                                            <Text style={{color: tokens.text}}>{checked ? '☑' : '☐'}</Text>
                                        </Pressable>
                                        <Pressable style={styles.rowBody} onPress={() => toggleFile(item.path)} testID={`file-ref-file-label-${item.path}`} accessibilityLabel={coreT({key: 'ui.chat.pick_file_aria', params: {label}})}>
                                            <Text style={{color: tokens.text, flex: 1}}>📄 {label}</Text>
                                        </Pressable>
                                    </View>
                                );
                            }}
                            ListEmptyComponent={<Text style={{color: tokens.textSecondary}}>{coreT({key: 'ui.chat.pick_file_empty'})}</Text>}
                        />
                    )}
                    <View style={styles.foot}>
                        <Pressable onPress={onClose} style={styles.footBtn}>
                            <Text style={{color: tokens.text}}>{coreT({key: 'ui.common.cancel'})}</Text>
                        </Pressable>
                        <Pressable
                            disabled={!canConfirm}
                            style={[
                                styles.footBtn,
                                {
                                    backgroundColor: canConfirm ? tokens.primary : tokens.border,
                                },
                            ]}
                            testID="file-ref-confirm"
                            onPress={handleConfirm}
                        >
                            <Text style={{color: '#fff'}}>{coreT({key: 'ui.common.confirm_alt'})}</Text>
                        </Pressable>
                    </View>
                </View>
            </View>
        </AppModal>
    );
}

const styles = StyleSheet.create({
    overlay: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.4)',
        justifyContent: 'flex-end',
    },
    panel: {
        maxHeight: '80%',
        padding: 16,
        borderTopLeftRadius: 16,
        borderTopRightRadius: 16,
    },
    title: {fontSize: 18, fontWeight: '600', marginBottom: 4},
    navBar: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 8,
        marginBottom: 8,
    },
    cwd: {flexGrow: 1, flexShrink: 1, fontSize: 13},
    navBtn: {paddingVertical: 4, paddingHorizontal: 4},
    list: {maxHeight: 360},
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 8,
        paddingHorizontal: 4,
        borderRadius: 8,
    },
    checkHit: {paddingVertical: 8, paddingHorizontal: 8},
    rowBody: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 8,
        paddingRight: 8,
    },
    foot: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        gap: 12,
        marginTop: 12,
    },
    footBtn: {
        paddingHorizontal: 16,
        paddingVertical: 10,
        borderRadius: 8,
    },
});
