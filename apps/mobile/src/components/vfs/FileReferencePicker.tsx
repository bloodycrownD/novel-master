/**
 * 只读文件/目录选择器（at-ref）：层级浏览 + 多选文件与目录，产出 @path token
 * （ChatComposer / PromptEditor 的 @ 选择器）。
 * 批量移动的目标目录选择已改走独立选择页（VfsMoveTarget + VfsFileManager 的
 * 选择模式），本组件不再有 pick-directory 分支。
 */
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View} from 'react-native';
import {WorkplaceEval} from '@novel-master/core/common';
import type {WorkplaceListRow} from '@novel-master/core/model/workplace';
import {VfsRoots} from '@novel-master/core/model/vfs';
import {useUnistyles} from 'react-native-unistyles';
import {AppModal} from '@/ui/dialog/AppModal';
import {coreT} from '@/lib/utils/i18n/core';
import {fileReferencePickerStyles} from '@/styles/components/vfs/file-reference-picker.styles';
import {FormatError} from '@/lib/errors/format-error';
import {Container} from '@/lib/container';
import {VfsRowMapper, parentLogicalPath} from '@/lib/logic/vfs/vfs-row-mapper';

type Props = {
    visible: boolean;
    projectId: string;
    sessionId: string;
    onClose: () => void;
    /** 确认后插入正文的 `@path` token（目录带尾 `/`）。 */
    onConfirm: (atPathTokens: string[]) => void;
};


// 偏离登记：文件名 FileReferencePicker 与组件同名，tsx helper namespace 不得撞组件名，
// 按内容主体（picker 子行过滤）起名 PickerRows；成员名不含完整主体词干，保留全名。
export const PickerRows = {
    /** 当前目录下的直子行（不含 cwd 自身；目录与文件均显示，含隐藏文件）。 */
    listPickerChildRows(rows: readonly WorkplaceListRow[], currentPath: string): WorkplaceListRow[] {
        return rows.filter(r => VfsRowMapper.isDirectChild(currentPath, r.path));
    },

    toggleInSet(prev: Set<string>, path: string): Set<string> {
        const next = new Set(prev);
        if (next.has(path)) {
            next.delete(path);
        } else {
            next.add(path);
        }
        return next;
    },
} as const;

export function FileReferencePicker(props: Props) {
    const {visible, onClose} = props;
    // ActivityIndicator 的 color 是 prop 不是 style，unistyles 管不到；主题经 useUnistyles 取。
    const {theme: tokens} = useUnistyles();
    const [rows, setRows] = useState<WorkplaceListRow[]>([]);
    const [currentPath, setCurrentPath] = useState('/');
    const [selectedFiles, setSelectedFiles] = useState<Set<string>>(new Set());
    const [selectedDirs, setSelectedDirs] = useState<Set<string>>(new Set());
    const [error, setError] = useState<string | undefined>();
    const [loading, setLoading] = useState(false);

    // 会话 at-ref 的工作区根按业务编号经核心层 VfsRoots 取（「编号 ↔ 路径」单源）。
    const workplaceRoot: string = VfsRoots.sessionWorkplace(props.projectId, props.sessionId);

    // 打开时一次拉全：tree 全根条目 → 编译智能排序规则 → evaluate 出规则视图（按根
    // 一份），平铺行由 buildListRows 推导；切目录只在前端过滤，不再重拉。
    const load = useCallback(async () => {
        setLoading(true);
        setError(undefined);
        try {
            const entries = await Container.get('vfsService').tree(workplaceRoot);
            if (!entries.ok) {
                setError(FormatError.format(entries.error));
                setRows([]);
                return;
            }
            const rules = await Container.get('smartSortRule').rule.queryByParams({});
            if (!rules.ok) {
                setError(FormatError.format(rules.error));
                setRows([]);
                return;
            }
            const compiled = WorkplaceEval.compileSmartSortRules(rules.value);
            if (!compiled.ok) {
                setError(FormatError.format(compiled.error));
                setRows([]);
                return;
            }
            const evaluated = WorkplaceEval.evaluate(workplaceRoot, entries.value, compiled.value);
            // 已知失败走 Result 收口（错误通道迁移四期）；未知异常仍走异常通道。
            if (!evaluated.ok) {
                setError(FormatError.format(evaluated.error));
                setRows([]);
                return;
            }
            setRows(WorkplaceEval.buildListRows(evaluated.value));
        } catch (err) {
            setError(FormatError.format(err));
            setRows([]);
        } finally {
            setLoading(false);
        }
    }, [workplaceRoot]);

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
        // token 列表拼装收进核心 ChatParts，经 chat 服务行触达（界面不直引 core/common 零件）。
        const tokens = Container.get('chat').tokensFromPickerSelection(selectedDirs, selectedFiles);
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
            <View style={fileReferencePickerStyles.overlay}>
                <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
                <View style={fileReferencePickerStyles.panel}>
                    <Text style={fileReferencePickerStyles.title}>{coreT({key: 'ui.chat.reference_files'})}</Text>
                    <Text style={fileReferencePickerStyles.hint}>{coreT({key: 'ui.chat.file_ref_hint'})}</Text>
                    <View style={fileReferencePickerStyles.navBar}>
                        <Text style={fileReferencePickerStyles.cwd} numberOfLines={1} testID="file-ref-cwd">
                            {currentPath}
                        </Text>
                        <Pressable
                            disabled={!canGoUp}
                            onPress={() => {
                                if (parentPath != null) {
                                    setCurrentPath(parentPath);
                                }
                            }}
                            style={fileReferencePickerStyles.navBtn}
                            testID="file-ref-go-up"
                        >
                            <Text style={fileReferencePickerStyles.navUp(canGoUp)}>
                                {coreT({key: 'ui.chat.parent_dir'})}
                            </Text>
                        </Pressable>
                        <Pressable onPress={selectCurrentDir} style={fileReferencePickerStyles.navBtn} testID="file-ref-select-cwd">
                            <Text style={fileReferencePickerStyles.navAction}>
                                {selectDirLabel}
                            </Text>
                        </Pressable>
                    </View>
                    {error ? <Text style={fileReferencePickerStyles.errorText}>{error}</Text> : null}
                    {loading ? (
                        <ActivityIndicator color={tokens.primary} />
                    ) : (
                        <FlatList
                            data={visibleRows}
                            keyExtractor={item => `${item.kind}:${item.path}`}
                            style={fileReferencePickerStyles.list}
                            renderItem={({item}) => {
                                const pathParts = item.path.split('/').filter(Boolean);
                                const label = pathParts[pathParts.length - 1] ?? item.path;
                                if (item.kind === 'dir') {
                                    const checked = selectedDirs.has(item.path);
                                    return (
                                        <View style={fileReferencePickerStyles.row} testID={`file-ref-dir-${item.path}`}>
                                            <Pressable
                                                onPress={() => setSelectedDirs(prev => PickerRows.toggleInSet(prev, item.path))}
                                                style={fileReferencePickerStyles.checkHit}
                                                testID={`file-ref-dir-check-${item.path}`}
                                                accessibilityLabel={coreT({key: 'ui.chat.pick_dir_aria', params: {label}})}
                                            >
                                                <Text style={fileReferencePickerStyles.checkMark}>{checked ? '☑' : '☐'}</Text>
                                            </Pressable>
                                            <Pressable style={fileReferencePickerStyles.rowBody} onPress={() => setCurrentPath(item.path)} testID={`file-ref-dir-enter-${item.path}`} accessibilityLabel={coreT({key: 'ui.chat.enter_dir_aria', params: {label}})}>
                                                <Text style={fileReferencePickerStyles.rowLabel}>
                                                    📁 {label}
                                                </Text>
                                                <Text style={fileReferencePickerStyles.rowChevron}>›</Text>
                                            </Pressable>
                                        </View>
                                    );
                                }
                                const checked = selectedFiles.has(item.path);
                                return (
                                    <View style={fileReferencePickerStyles.row} testID={`file-ref-file-row-${item.path}`}>
                                        <Pressable onPress={() => toggleFile(item.path)} style={fileReferencePickerStyles.checkHit} testID={`file-ref-file-${item.path}`} accessibilityLabel={coreT({key: 'ui.chat.pick_file_aria', params: {label}})}>
                                            <Text style={fileReferencePickerStyles.checkMark}>{checked ? '☑' : '☐'}</Text>
                                        </Pressable>
                                        <Pressable style={fileReferencePickerStyles.rowBody} onPress={() => toggleFile(item.path)} testID={`file-ref-file-label-${item.path}`} accessibilityLabel={coreT({key: 'ui.chat.pick_file_aria', params: {label}})}>
                                            <Text style={fileReferencePickerStyles.rowLabel}>📄 {label}</Text>
                                        </Pressable>
                                    </View>
                                );
                            }}
                            ListEmptyComponent={<Text style={fileReferencePickerStyles.emptyText}>{coreT({key: 'ui.chat.pick_file_empty'})}</Text>}
                        />
                    )}
                    <View style={fileReferencePickerStyles.foot}>
                        <Pressable onPress={onClose} style={fileReferencePickerStyles.footBtn}>
                            <Text style={fileReferencePickerStyles.footBtnText}>{coreT({key: 'ui.common.cancel'})}</Text>
                        </Pressable>
                        <Pressable
                            disabled={!canConfirm}
                            style={[fileReferencePickerStyles.footBtn, fileReferencePickerStyles.footBtnPrimary(canConfirm)]}
                            testID="file-ref-confirm"
                            onPress={handleConfirm}
                        >
                            <Text style={fileReferencePickerStyles.footBtnTextOnPrimary}>{coreT({key: 'ui.common.confirm_alt'})}</Text>
                        </Pressable>
                    </View>
                </View>
            </View>
        </AppModal>
    );
}

