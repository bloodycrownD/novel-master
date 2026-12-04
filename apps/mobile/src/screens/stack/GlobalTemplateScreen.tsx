/**
 * 全局文件浏览器（profile 入口）：只读物理树视图。
 * 数据源为跨域拼接的 physicalVfs（根 `/`），不提供任何写操作。
 * 路径由栈页头部以面包屑承载（与项目工作区同款，头部与页面同底色，只有卡片是白的）；子目录时返回逐级上翻。
 */
import React, {forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {VfsCrumbs} from '@/ui/vfs-file-manager/VfsCrumbs';
import {VfsFileManager} from '../../ui/vfs-file-manager/VfsFileManager';
import {useVfsFileManager, type VfsFileManagerHandle} from '@/lib/hooks/vfs/useVfsFileManager';
import {useRuntime} from '../../hooks/useRuntime';
import {useVfsBackNavigation} from '@/lib/hooks/vfs/useVfsBackNavigation';
import type {VfsCrumb} from '@/lib/hooks/vfs/types';
import type {RootStackParamList} from '../../navigation/types';
import {coreT} from '../../i18n/core';
import {useTheme} from '../../theme/ThemeProvider';

type Nav = NativeStackNavigationProp<RootStackParamList>;

type GlobalVfsBrowserProps = {
    readonly onOpenFile: (path: string) => void;
    readonly onDirectoryChange: () => void;
    /** 面包屑变化时上报（头部标题位据此重画），连同跳转某一层的动作。 */
    readonly onCrumbsChange: (crumbs: readonly VfsCrumb[], goTo: (path: string) => void) => void;
};

/** 只读全局文件浏览器的内层组件：hook 状态挂这里，屏本体只管头部与返回接线。 */
const GlobalVfsBrowser = forwardRef<VfsFileManagerHandle, GlobalVfsBrowserProps>(function GlobalVfsBrowser(props, ref) {
    const runtime = useRuntime();
    const fm = useVfsFileManager({
        // 只读模式下 scope 不参与任何写调用，仅满足形状。
        scope: {kind: 'global'},
        vfs: runtime.physicalVfs(),
        rootPath: '/',
        readOnly: true,
        onOpenFile: props.onOpenFile,
        onDirectoryChange: props.onDirectoryChange,
    });
    useImperativeHandle(ref, () => fm.handle, [fm.handle]);
    const {crumbs} = fm;
    const {onCrumbsChange} = props;
    useEffect(() => {
        onCrumbsChange(crumbs, fm.goTo);
    }, [crumbs, fm.goTo, onCrumbsChange]);
    // 路径由栈页头部承载，管理器不再画自己的上级行。
    return <VfsFileManager fm={fm} actionsInHost />;
});

export function GlobalTemplateScreen() {
    const {tokens} = useTheme();
    const navigation = useNavigation<Nav>();
    const fileRef = useRef<VfsFileManagerHandle>(null);
    const [crumbs, setCrumbs] = useState<readonly VfsCrumb[]>([]);
    const goToRef = useRef<(path: string) => void>(() => undefined);
    const onCrumbsChange = useCallback((next: readonly VfsCrumb[], goTo: (path: string) => void) => {
        goToRef.current = goTo;
        setCrumbs((prev) => (prev.length === next.length && prev.every((crumb, i) => crumb.path === next[i]?.path) ? prev : next));
    }, []);
    // 面包屑节点只在路径变化时重建：返回钩子把它列进 effect 依赖，而重设头部覆盖会让本屏重渲染，
    // 节点若每次渲染都是新的就会「重设 → 重渲染 → 重设」死循环。
    const titleNode = useMemo(
        () => <VfsCrumbs title={coreT({key: "ui.nav.file_browser"})} crumbs={crumbs} onGoTo={(path) => goToRef.current(path)} testIDPrefix="global-template-crumb" showFolderIcon={false} />,
        [crumbs],
    );
    // 返回上翻三件套（header 覆盖/硬件返回/侧滑手势）见 hook 内注释。
    const {syncGestureEnabled} = useVfsBackNavigation(fileRef, navigation, {titleNode, blendWithPage: true});

    const openFile = useCallback(
        (path: string) => {
            navigation.navigate('FileEditor', {
                path,
                scopeKind: 'physical',
            });
        },
        [navigation],
    );

    return (
        <View style={[styles.root, {backgroundColor: tokens.background}]}>
            <GlobalVfsBrowser ref={fileRef} onCrumbsChange={onCrumbsChange} onOpenFile={openFile} onDirectoryChange={syncGestureEnabled} />
        </View>
    );
}

const styles = StyleSheet.create({
    root: {flex: 1},
});
