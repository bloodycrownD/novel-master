/**
 * 技能详情页：内嵌技能文件浏览器（SkillFileManager；元信息展示与
 * 「编辑信息」入口已按 2026-09-12 用户拍板收敛至管理页行菜单单点）。
 *
 * - 列表数据来自 listSkills（按域），找不到技能（被并行删除等）时安全踢回管理页。
 * - 打开文件跳 FileEditor 的 skill scope（skillRef 带域定位，路径锚定
 *   /meta/skills/{name}/{rel}）。
 * - 文件结构变化（新建/删除辅助文件）后刷新清单。
 */
import React, {forwardRef, useCallback, useImperativeHandle, useRef, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {useFocusEffect, useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {SkillListItem} from '@novel-master/core/skills';
import type {VfsScope, VfsService} from '@novel-master/core/vfs';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {VfsFileManager} from '@/ui/vfs-file-manager/VfsFileManager';
import {useVfsFileManager, type VfsFileManagerHandle} from '@/lib/hooks/vfs/useVfsFileManager';
import {Services} from '@/lib/service/services';
import {useVfsBackNavigation} from '@/lib/hooks/vfs/useVfsBackNavigation';
import type {RootStackParamList} from '@/navigation/types';
import {useTheme} from '@/theme/ThemeProvider';
import {useToast} from '@/shell/providers/ToastHost';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/i18n/core';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type DetailRoute = RouteProp<RootStackParamList, 'SkillDetail'>;

type SkillVfsBrowserProps = {
    readonly scope: VfsScope;
    readonly vfs: VfsService;
    readonly rootPath: string;
    readonly onOpenFile: (path: string) => void;
    readonly onDirectoryChange: () => void;
    readonly isProtectedPath: (path: string) => string | null;
    readonly pathLabel: (path: string) => string;
};

/** 技能文件浏览器的内层组件：hook 状态挂这里（无 pull/push，技能域不传 workplace）。 */
const SkillVfsBrowser = forwardRef<VfsFileManagerHandle, SkillVfsBrowserProps>(function SkillVfsBrowser(props, ref) {
    const fm = useVfsFileManager({
        scope: props.scope,
        vfs: props.vfs,
        rootPath: props.rootPath,
        onOpenFile: props.onOpenFile,
        onDirectoryChange: props.onDirectoryChange,
        isProtectedPath: props.isProtectedPath,
        pathLabel: props.pathLabel,
    });
    useImperativeHandle(ref, () => fm.handle, [fm.handle]);
    return <VfsFileManager fm={fm} />;
});

export function SkillDetailScreen() {
    const {tokens} = useTheme();
    const {showToast} = useToast();
    const navigation = useNavigation<Nav>();
    const route = useRoute<DetailRoute>();
    const {domain, name, projectId} = route.params;

    const [item, setItem] = useState<SkillListItem | null>(null);
    const [loading, setLoading] = useState(true);
    // 踢回只做一次：reload 多次 notFound 也只弹一次 toast + goBack
    const kickedRef = useRef(false);

    const reload = useCallback(async () => {
        setLoading(true);
        try {
            const list = await Services.get().skills.service().listSkills(domain === 'global' ? 'global' : {projectId: projectId!});
            // nm-throw: keep — UI 回调解包边界：失败位转 throw 交本地 catch toast（React 回调，调用方改不动）
            if (list.kind === 'failed') throw list.error;
            // 未注入 hooks：中断分支不可达；真出现时按「清单不可用」收尾，不伪造空清单。
            if (list.kind !== 'completed') return;
            const found = list.value.find(entry => entry.name === name) ?? null;
            setItem(found);
            if (found == null && !kickedRef.current) {
                kickedRef.current = true;
                showToast(coreT({key: "ui.skills.missing_toast"}));
                navigation.goBack();
                return;
            }
        } catch (error) {
            showToast(ToastMessage.toast(coreT({key: "ui.skills.load_failed"}), error), {kind: 'error'});
        } finally {
            setLoading(false);
        }
    }, [domain, projectId, name, showToast, navigation]);

    // 标题 = 技能名；返回上翻三件套（header 覆盖/硬件返回/侧滑手势）见 hook 内注释。
    const fileRef = useRef<VfsFileManagerHandle>(null);
    const {syncGestureEnabled} = useVfsBackNavigation(fileRef, navigation, {
        title: name,
    });

    const onScreenFocus = useCallback(() => {
        reload().catch(() => undefined);
    }, [reload]);
    useFocusEffect(onScreenFocus);

    const skillRoot = `/meta/skills/${name}`;
    // 技能域直接复用文件浏览器（workplace 不传，纳入/目录规则菜单自动隐藏）。
    // 技能已重定位到独立 meta 域，这里取 meta 域 vfs/scope（逻辑路径 /meta/skills 不变）。
    // SKILL.md 是技能入口，拦截删除/重命名/移动，其余文件全功能开放（含新建目录）。
    const fileScope: VfsScope = domain === 'global' ? {kind: 'global-meta'} : {kind: 'project-meta', projectId: projectId!};
    const fileVfs = domain === 'global' ? Services.get().skills.metaVfs.global() : Services.get().skills.metaVfs.project(projectId!);

    const openFile = useCallback(
        (fullPath: string) => {
            navigation.navigate('FileEditor', {
                path: fullPath,
                scopeKind: 'skill',
                skillRef: {
                    domain,
                    name,
                    ...(domain === 'project' && projectId != null ? {projectId} : {}),
                },
            });
        },
        [navigation, domain, name, projectId],
    );

    if (loading && item == null) {
        return (
            <View style={[styles.root, styles.center, {backgroundColor: tokens.background}]}>
                <ListStateView kind="loading" testID="skill-detail-state" />
            </View>
        );
    }

    if (item == null) {
        return (
            <View style={[styles.root, styles.center, {backgroundColor: tokens.background}]}>
                <ListStateView kind="empty" testID="skill-detail-state" message={coreT({key: "ui.skills.missing_toast"})} />
            </View>
        );
    }

    return (
        <View style={[styles.root, {backgroundColor: tokens.background}]}>
            <SkillVfsBrowser
                ref={fileRef}
                scope={fileScope}
                vfs={fileVfs}
                rootPath={skillRoot}
                // 目录变化时同步侧滑手势开关：根目录开（侧滑退出），子目录关（防误退）。
                onDirectoryChange={syncGestureEnabled}
                onOpenFile={openFile}
                isProtectedPath={path => (path === `${skillRoot}/SKILL.md` ? coreT({key: "ui.skills.entry_protected_mobile"}) : null)}
                pathLabel={path => (path === skillRoot ? '/' : path.slice(skillRoot.length))}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    root: {flex: 1},
    center: {justifyContent: 'center'},
});
