/**
 * 批量移动的目标目录选择页（风格稿 skill-forms 3A）：就是文件浏览器那套界面——
 * 同一导航栏（AppHeader + 返回键逐级上翻到根再退出）、同一面包屑卡片（VfsPathCard）、
 * 同一目录行（VfsFileManager），选择模式只列文件夹、不显示文件；底部胶囊一颗
 * 「移到这里」，当前位置是原位置（或被移动项自身子树）时置灰。
 * 面包屑与任何文字只显示相对当前根的路径，绝不出现内部完整路径。
 * 确认回调经 vfsMoveTargetSlot 传（push 前由入口写入、挂载读走；函数不进路由参数）。
 */
import React, {useCallback, useEffect, useImperativeHandle, useMemo, useRef} from 'react';
import {StyleSheet, View} from 'react-native';
import {useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {Path} from '@novel-master/core/common';
import {Services} from '@/lib/service/services';
import {vfsMoveTargetSlot} from '@/lib/hooks/vfs/vfs-move-target-callback';
import {useVfsFileManager, type VfsFileManagerHandle} from '@/lib/hooks/vfs/useVfsFileManager';
import {useVfsBackNavigation} from '@/lib/hooks/vfs/useVfsBackNavigation';
import {useBatchModeBottomInset} from '@/components/batch/BatchMode';
import {VfsFileManager} from '@/components/vfs/VfsFileManager';
import {VfsPathCard} from '@/ui/vfs-file-manager/VfsPathCard';
import {BatchActionCapsule} from '@/ui/batch/BatchActionCapsule';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {coreT} from '@/i18n/core';
import {useTheme} from '@/ui/theme/ThemeContext';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type MoveRoute = RouteProp<RootStackParamList, 'VfsMoveTarget'>;

export function VfsMoveTargetScreen() {
    const {tokens} = useTheme();
    const navigation = useNavigation<Nav>();
    const route = useRoute<MoveRoute>();
    const {rootPath, originDir, blockedPaths, rootLabel} = route.params;

    // 确认回调由「移动」入口 push 前写槽，本页挂载读走；槽空（进程被回收后的路由恢复）退回。
    const onConfirmRef = useRef(vfsMoveTargetSlot.take());
    const fileRef = useRef<VfsFileManagerHandle>(null);
    // 单树 VFS 经服务注册表出口（统一路径模型全库只有一棵树，与技能详情页同一出口，不经 runtime）。
    const vfs = useMemo(() => Services.get().skills.vfs(), []);
    const fm = useVfsFileManager({
        vfs,
        rootPath,
        // 选择页只浏览：不接任何写入口（新建/行菜单/批量/规则全部随 readOnly 隐藏）。
        readOnly: true,
        onOpenFile: () => undefined,
        // 路径显示只取根以下的部分（相对当前根），根显示 /，越界回退段名。
        pathLabel: path => {
            if (path === rootPath) {
                return '/';
            }
            const rel = Path.relative(rootPath, path);
            return rel.ok ? rel.value : Path.basename(path);
        },
    });
    useImperativeHandle(fileRef, () => fm.handle, [fm.handle]);
    // 头部返回键与系统返回都在子目录时逐级上翻、根目录才退出本页（沿用文件浏览器同一 hook）。
    useVfsBackNavigation(fileRef, navigation, {title: coreT({key: 'ui.vfs.move_title'}), blendWithPage: true});

    // 确认回调槽空（进程被回收后的路由恢复）退回；有回调才接通「移到这里」。
    useEffect(() => {
        if (onConfirmRef.current == null) {
            navigation.goBack();
        }
    }, [navigation]);

    // 底部胶囊（「移到这里」）悬浮在列表之上：列表末尾留出它的高度，末项才不被盖住。
    const capsuleInset = useBatchModeBottomInset(true);
    const insets = useSafeAreaInsets();
    // 当前位置是原位置（或被移动项自身子树）时置灰；确认收当前目录回宿主执行移动并退出本页。
    const isBlockedTarget = useCallback((dirPath: string) => blockedPaths.some(source => Path.hasPrefix(dirPath, source)), [blockedPaths]);
    const canMoveHere = fm.currentPath !== originDir && !isBlockedTarget(fm.currentPath);
    const moveHere = () => {
        onConfirmRef.current?.(fm.currentPath);
        navigation.goBack();
    };

    return (
        <View style={[styles.root, {backgroundColor: tokens.background}]}>
            <View style={styles.pathWrap}>
                <VfsPathCard rootLabel={rootLabel} crumbs={fm.crumbs} onGoTo={fm.goTo} />
            </View>
            <VfsFileManager fm={fm} actionsInHost bottomInset={capsuleInset} selectBlockedPaths={blockedPaths} />
            <BatchActionCapsule
                testIDPrefix="vfs-move-target"
                actions={[{key: 'move-here', label: coreT({key: 'ui.vfs.move_here'}), line: 'folder-move', disabled: !canMoveHere, onPress: moveHere}]}
                insetsBottom={insets.bottom}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    root: {flex: 1},
    // 与技能文件页 / 全部文件页同款：路径卡片的左右留白与上下留白。
    pathWrap: {paddingHorizontal: 5, paddingTop: 6},
});
