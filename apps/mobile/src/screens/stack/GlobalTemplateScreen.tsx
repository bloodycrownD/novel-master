/**
 * 全部文件（profile 入口）：通用文件浏览器。
 * 统一路径模型后全库只有一棵树，本页挂单树 VfsService 从根 `/` 浏览全库，
 * 能力与其它文件浏览器一致（导航/新建/改名/删除/导入导出）。
 * 头部返回键直接退出本页；跨级跳转靠列表上方的路径卡片（VfsPathCard）；
 * 系统返回（硬件返回键 / 侧滑）在子目录时逐级上翻，根目录才退出。
 * 头部与页面同底色，只有卡片是白的。
 */
import React, {useCallback, useImperativeHandle, useRef} from 'react';
import {StyleSheet, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {VfsFileManager} from '../../ui/vfs-file-manager/VfsFileManager';
import {VfsPathCard} from '@/ui/vfs-file-manager/VfsPathCard';
import {useVfsFileManager, type VfsFileManagerHandle} from '@/lib/hooks/vfs/useVfsFileManager';
import {useVfsBackNavigation} from '@/lib/hooks/vfs/useVfsBackNavigation';
import {useRuntime} from '../../hooks/useRuntime';
import type {RootStackParamList} from '../../navigation/types';
import {coreT} from '../../i18n/core';
import {useTheme} from '../../theme/ThemeProvider';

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
    // 头部返回直接退出 + 头部与页面同底色（blendWithPage）：都经 useVfsBackNavigation 的唯一写入口。
    useVfsBackNavigation(fileRef, navigation, {exitFromHeader: true, blendWithPage: true});

    return (
        <View style={[styles.root, {backgroundColor: tokens.background}]}>
            {/* 路径卡片常驻：根目录时只有根一级。 */}
            <View style={styles.pathWrap}>
                <VfsPathCard rootLabel={coreT({key: "ui.vfs.all_files"})} crumbs={crumbs} onGoTo={goTo} />
            </View>
            {/* 路径由路径卡片承载，管理器不画自己的上级行。 */}
            <VfsFileManager fm={fm} actionsInHost />
        </View>
    );
}

const styles = StyleSheet.create({
    root: {flex: 1},
    pathWrap: {paddingHorizontal: 5, paddingTop: 6},
});
