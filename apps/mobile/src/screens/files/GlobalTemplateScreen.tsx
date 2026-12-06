/**
 * 全部文件（profile 入口）：通用文件浏览器。
 * 统一路径模型后全库只有一棵树，本页挂单树 VfsService 从根 `/` 浏览全库，
 * 能力与其它文件浏览器一致（导航/新建/改名/删除/导入导出）。
 * 头部返回键直接退出本页；跨级跳转靠列表上方的路径卡片（VfsPathCard）；
 * 系统返回（硬件返回键 / 侧滑）在子目录时逐级上翻，根目录才退出。
 * 头部与页面同底色，只有卡片是白的。多选走统一多选框架（BatchMode）：
 * 长按进入 → 顶栏「已选 N 项」+ 全选、返回键退出，底部操作胶囊 移动/删除。
 */
import React, {useCallback, useImperativeHandle, useMemo, useRef} from 'react';
import {StyleSheet, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {BatchMode, useBatchModeBottomInset} from '@/components/batch/BatchMode';
import {VfsBatchBridge} from '@/components/batch/vfs-batch-bridge';
import {VfsFileManager} from '@/components/vfs/VfsFileManager';
import {VfsPathCard} from '@/ui/vfs-file-manager/VfsPathCard';
import {useVfsFileManager, type VfsFileManagerHandle} from '@/lib/hooks/vfs/useVfsFileManager';
import {useVfsBackNavigation} from '@/lib/hooks/vfs/useVfsBackNavigation';
import {useRuntime} from '@/components/app/useRuntime';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {coreT} from '@/i18n/core';
import {useTheme} from '@/ui/theme/ThemeContext';

type Nav = NativeStackNavigationProp<RootStackParamList>;

export function GlobalTemplateScreen() {
    const {tokens} = useTheme();
    const navigation = useNavigation<Nav>();
    const runtime = useRuntime();
    const fileRef = useRef<VfsFileManagerHandle>(null);
    const fm = useVfsFileManager({
        // 通用浏览器：单树服务从根浏览全库，无会话身份（userVfsTurn 写通道不接）。
        vfs: runtime.vfs(),
        rootPath: '/',
        // 批量「移动」进目标目录选择页：面包屑根一级 = 全部文件。
        moveTargetLabel: coreT({key: 'ui.vfs.all_files'}),
        onOpenFile: useCallback(
            (path: string) => {
                navigation.navigate('FileEditor', {path});
            },
            [navigation],
        ),
        onOpenFileHistory: useCallback(
            (path: string) => {
                navigation.navigate('FileHistory', {path});
            },
            [navigation],
        ),
    });
    const {crumbs, goTo} = fm;
    useImperativeHandle(fileRef, () => fm.handle, [fm.handle]);
    // 系统返回（硬件返回键 / 侧滑）在子目录时逐级上翻、根目录才退出；头部返回键不接管
    // （直接退出本页）。顶栏 override 由下面 BatchMode 的 stack-header 槽统一写
    // （普通态只写 blendWithPage——标题走页面配置，多选态换「已选 N 项」+ 全选）。
    useVfsBackNavigation(fileRef, navigation, {exitFromHeader: true});

    // 勾选状态适配与底部胶囊动作（移动/删除）经 VfsBatchBridge：独立成页浏览器的统一多选接线单源。
    const selection = VfsBatchBridge.selection(fm);
    const rowIds = useMemo(() => fm.rows.map(row => row.path), [fm.rows]);
    // 多选态底部胶囊占掉的高度：列表底部留出来，最后一项才不被盖住。
    const batchInset = useBatchModeBottomInset(fm.batch.active);

    return (
        <View style={[styles.root, {backgroundColor: tokens.background}]}>
            {/* 路径卡片常驻：根目录时只有根一级。 */}
            <View style={styles.pathWrap}>
                <VfsPathCard rootLabel={coreT({key: "ui.vfs.all_files"})} crumbs={crumbs} onGoTo={goTo} />
            </View>
            {/* 路径由路径卡片承载，管理器不画自己的上级行。 */}
            <VfsFileManager fm={fm} actionsInHost bottomInset={batchInset} />
            {/* 统一多选框架：长按进入，底部操作胶囊 移动/删除（顶栏由 BatchMode 接管）。 */}
            <BatchMode
                selection={selection}
                allIds={rowIds}
                actions={VfsBatchBridge.capsuleActions(fm)}
                testIDPrefix="global-files-batch"
                top="stack-header"
            />
        </View>
    );
}

const styles = StyleSheet.create({
    root: {flex: 1},
    pathWrap: {paddingHorizontal: 5, paddingTop: 6},
});
