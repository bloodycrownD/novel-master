/**
 * 技能详情页：内嵌技能文件浏览器（复用工作区同款 VfsFileManager；元信息展示与
 * 「编辑信息」入口已按 2026-09-12 用户拍板收敛至管理页行菜单单点）。
 *
 * - 列表数据来自 listSkills（按域），找不到技能（被并行删除等）时安全踢回管理页。
 * - 打开文件跳 FileEditor（统一路径模型：路径即身份，无需域引用）。
 * - 文件结构变化（新建/删除辅助文件）后刷新清单。
 * - 顶栏动作位只有「新建」（新建目录/新建文件，浮窗菜单派发给浏览器的 more 通道）；
 *   浏览器自己的「⋯ 更多」按钮隐藏（2026-12-06 拍板：技能页普通态不设「更多」，
 *   多选态沿用浏览器 BatchBar 的移动/删除/全选）。
 */
import React, {forwardRef, useCallback, useImperativeHandle, useMemo, useRef, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {useFocusEffect, useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {SKILL_ENTRY_FILE, type SkillListItem} from '@novel-master/core/skills';
import type {VfsService} from '@novel-master/core/vfs';
import {VfsRoots} from '@novel-master/core/vfs';
import {Path} from '@novel-master/core/common';
import {IconButton} from '@/ui/button/IconButton';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {PopoverMenu} from '@/ui/popover-menu/PopoverMenu';
import {VfsFileManager} from '@/lib/components/vfs/VfsFileManager';
import {useVfsFileManager, type VfsFileManagerHandle} from '@/lib/hooks/vfs/useVfsFileManager';
import {Services} from '@/lib/service/services';
import {useVfsBackNavigation} from '@/lib/hooks/vfs/useVfsBackNavigation';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {useTheme} from '@/ui/theme/ThemeContext';
import {useToast} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/i18n/core';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type DetailRoute = RouteProp<RootStackParamList, 'SkillDetail'>;

type SkillVfsBrowserProps = {
    readonly vfs: VfsService;
    readonly rootPath: string;
    readonly onOpenFile: (path: string) => void;
    readonly onOpenFileHistory: (path: string) => void;
    readonly onDirectoryChange: () => void;
    readonly isProtectedPath: (path: string) => string | null;
    readonly pathLabel: (path: string) => string;
};

/** 技能文件浏览器的内层组件：hook 状态挂这里（无 pull/push，技能子树不传 workplace）。 */
const SkillVfsBrowser = forwardRef<VfsFileManagerHandle, SkillVfsBrowserProps>(function SkillVfsBrowser(props, ref) {
    const fm = useVfsFileManager({
        vfs: props.vfs,
        rootPath: props.rootPath,
        onOpenFile: props.onOpenFile,
        onOpenFileHistory: props.onOpenFileHistory,
        onDirectoryChange: props.onDirectoryChange,
        isProtectedPath: props.isProtectedPath,
        pathLabel: props.pathLabel,
    });
    useImperativeHandle(ref, () => fm.handle, [fm.handle]);
    return <VfsFileManager fm={fm} hideMoreButton />;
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
    // 顶栏「新建」浮窗菜单的显隐（锚定动作位按钮，两项派发给浏览器的 more 通道）。
    const [createMenuOpen, setCreateMenuOpen] = useState(false);
    // 单树 VFS 经服务注册表出口（设置页守卫：本屏不直接碰 runtime）。
    const vfs = useMemo(() => Services.get().skills.vfs(), []);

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

    // 标题 = 展示名（变更点 38：迁移后 name 是随机编号，界面统一显示 displayName，
    // 缺省回落 name；清单异步加载完成前先落 name，加载后随 item 更新）。
    // 返回上翻三件套（header 覆盖/硬件返回/侧滑手势）见 hook 内注释。
    const fileRef = useRef<VfsFileManagerHandle>(null);
    // 顶栏「新建」：浮窗菜单两项（新建目录/新建文件）直接借浏览器 moreMenu 的派发通道
    // （同名 prompt / 条目名校验链路），不在页面重写一套新建逻辑。
    const dispatchCreate = useCallback((action: 'create-directory' | 'create-file') => {
        setCreateMenuOpen(false);
        fileRef.current?.toolbar.moreMenu?.onSelect(action);
    }, []);
    const headerAction = (
        <PopoverMenu
            visible={createMenuOpen}
            onClose={() => setCreateMenuOpen(false)}
            testID="skill-detail-create-menu"
            items={[
                {label: coreT({key: 'ui.vfs.menu_create_directory'}), line: 'folder-plus', testID: 'skill-detail-create-directory', onPress: () => dispatchCreate('create-directory')},
                {label: coreT({key: 'ui.vfs.create_file'}), line: 'file-plus', testID: 'skill-detail-create-file', onPress: () => dispatchCreate('create-file')},
            ]}
        >
            <IconButton line="plus-square" tone="primary" onPress={() => setCreateMenuOpen(true)} accessibilityLabel={coreT({key: 'ui.common.new'})} testID="skill-detail-create" />
        </PopoverMenu>
    );
    const {syncGestureEnabled} = useVfsBackNavigation(fileRef, navigation, {title: item?.displayName ?? name, action: headerAction});

    const onScreenFocus = useCallback(() => {
        reload().catch(() => undefined);
    }, [reload]);
    useFocusEffect(onScreenFocus);

    // 技能目录在单树上的绝对路径：按业务编号经核心层 VfsRoots 取技能根再 join 名字（单源，不自拼）。
    // 渲染期同步解包，解不开（路由参数非法）按路径错误处理：回落空态，不在渲染期抛异常。
    const joined = Path.join(VfsRoots.skillRoot(domain, projectId), name);
    const skillRoot = joined.ok ? joined.value : null;
    // 技能子树直接复用文件浏览器（workplace 不传，纳入/目录规则菜单自动隐藏）。
    // SKILL.md 是技能入口，拦截删除/重命名/移动，其余文件全功能开放（含新建目录）。
    const openFile = useCallback(
        (fullPath: string) => {
            navigation.navigate('FileEditor', {path: fullPath});
        },
        [navigation],
    );
    const openFileHistory = useCallback(
        (fullPath: string) => {
            navigation.navigate('FileHistory', {path: fullPath});
        },
        [navigation],
    );

    if (loading && item == null) {
        return (
            <View style={[styles.root, styles.center, {backgroundColor: tokens.background}]}>
                <ListStateView kind="loading" testID="skill-detail-state" />
            </View>
        );
    }

    if (item == null || skillRoot == null) {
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
                vfs={vfs}
                rootPath={skillRoot}
                // 目录变化时同步侧滑手势开关：根目录开（侧滑退出），子目录关（防误退）。
                onDirectoryChange={syncGestureEnabled}
                onOpenFile={openFile}
                onOpenFileHistory={openFileHistory}
                // SKILL.md 入口的树内绝对路径保护判定（join 走核心层，入口文件名取核心层
                // SKILL_ENTRY_FILE 单源）；路径标签显示技能根下的相对路径（Path.relative，
                // 根显示 /，越界回退文件名）。
                isProtectedPath={path => {
                    const entry = Path.join(skillRoot, SKILL_ENTRY_FILE);
                    return entry.ok && path === entry.value ? coreT({key: "ui.skills.entry_protected_mobile"}) : null;
                }}
                pathLabel={path => {
                    if (path === skillRoot) {
                        return '/';
                    }
                    const rel = Path.relative(skillRoot, path);
                    return rel.ok ? rel.value : Path.basename(path);
                }}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    root: {flex: 1},
    center: {justifyContent: 'center'},
});
