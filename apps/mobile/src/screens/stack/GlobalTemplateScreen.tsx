/**
 * 全局文件浏览器（profile 入口）：只读物理树视图。
 * 数据源为跨域拼接的 physicalVfs（根 `/`），不提供任何写操作。
 * 头部返回键直接退出本页；跨级跳转靠列表上方的路径卡片（VfsPathCard）；
 * 系统返回（硬件返回键 / 侧滑）在子目录时逐级上翻，根目录才退出。
 * 头部与页面同底色，只有卡片是白的。
 */
import React, {useCallback, useEffect, useImperativeHandle, useRef} from 'react';
import {StyleSheet, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {VfsFileManager} from '../../ui/vfs-file-manager/VfsFileManager';
import {VfsPathCard} from '@/ui/vfs-file-manager/VfsPathCard';
import {useVfsFileManager, type VfsFileManagerHandle} from '@/lib/hooks/vfs/useVfsFileManager';
import {useVfsBackNavigation} from '@/lib/hooks/vfs/useVfsBackNavigation';
import {useRuntime} from '../../hooks/useRuntime';
import {useStackOverrideSetter} from '@/navigation/HeaderContext';
import {type VfsCrumb} from '@/lib/hooks/vfs/types';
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
        // 只读模式下 scope 不参与任何写调用，仅满足形状。
        scope: {kind: 'global'},
        vfs: runtime.physicalVfs(),
        rootPath: '/',
        readOnly: true,
        onOpenFile: useCallback(
            (path: string) => {
                navigation.navigate('FileEditor', {
                    path,
                    scopeKind: 'physical',
                });
            },
            [navigation],
        ),
    });
    const {crumbs, goTo} = fm;
    useImperativeHandle(fileRef, () => fm.handle, [fm.handle]);
    useVfsBackNavigation(fileRef, navigation, {exitFromHeader: true});

    // 头部与页面同底色、不画底边线。
    const setStackOverride = useStackOverrideSetter();
    useEffect(() => {
        setStackOverride({blendWithPage: true});
        return () => setStackOverride(undefined);
    }, [setStackOverride]);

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
