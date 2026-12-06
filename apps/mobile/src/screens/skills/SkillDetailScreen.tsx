/**
 * 技能详情页：内嵌技能文件浏览器，与「全部文件」页（GlobalTemplateScreen）同一套装配：
 * - 页面顶栏是统一导航栏：普通态标题（技能展示名）+ 动作位「新建」（新建目录/新建文件
 *   浮窗菜单，派发给浏览器的 more 通道），没有「更多」；多选态整套顶栏（「已选 N 项」+
 *   全选 + 返回键退出多选）由统一多选框架 BatchMode 的 stack-header 槽接管，「新建」让位。
 * - 跨级跳转靠常驻在列表上方的路径卡片（VfsPathCard，根一级 = 技能名）；
 *   浏览器以 actionsInHost 运行，不画自己的上级行 / 批量条 / 「⋯ 更多」。
 * - 返回三条：顶栏返回键直接退出本页（override 不接管 onBack）；系统返回（硬件返回键 /
 *   侧滑）在子目录时逐级上翻，根目录才退出（useVfsBackNavigation 的 exitFromHeader 口径，
 *   与「全部文件」页一致）。
 * - 多选走统一多选框架（BatchMode：长按进入，底部操作胶囊 移动/删除）；SKILL.md 是技能
 *   入口，删除/重命名/移动（含批量）由浏览器的 isProtectedPath 通道拦截。
 * - 列表数据来自 listSkills（按域），找不到技能（被并行删除等）时安全踢回管理页；
 *   打开文件跳 FileEditor（统一路径模型：路径即身份）。
 */
import React, {forwardRef, useCallback, useImperativeHandle, useMemo, useRef, useState, type ReactNode} from 'react';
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
import {VfsPathCard} from '@/ui/vfs-file-manager/VfsPathCard';
import {BatchMode, useBatchModeBottomInset} from '@/components/batch/BatchMode';
import {VfsBatchBridge} from '@/components/batch/vfs-batch-bridge';
import {VfsFileManager} from '@/components/vfs/VfsFileManager';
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
    /** 顶栏标题与路径卡片根标签：技能展示名（缺省回落 name）。 */
    readonly title: string;
    /** 顶栏动作位的「新建」浮窗菜单（普通态；多选态由 BatchMode 换成全选开关）。 */
    readonly headerAction: ReactNode;
    readonly onOpenFile: (path: string) => void;
    readonly onOpenFileHistory: (path: string) => void;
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
        isProtectedPath: props.isProtectedPath,
        pathLabel: props.pathLabel,
        // 批量「移动」进目标目录选择页：面包屑根一级 = 技能展示名。
        moveTargetLabel: props.title,
    });
    useImperativeHandle(ref, () => fm.handle, [fm.handle]);
    // 勾选状态适配与底部胶囊动作（移动/删除）经 VfsBatchBridge：独立成页浏览器的统一多选接线单源。
    const selection = VfsBatchBridge.selection(fm);
    const rowIds = useMemo(() => fm.rows.map(row => row.path), [fm.rows]);
    // 多选态底部胶囊占掉的高度：列表底部留出来，最后一项才不被盖住。
    const batchInset = useBatchModeBottomInset(fm.batch.active);

    return (
        <View style={styles.fill}>
            {/* 路径卡片常驻在列表上方（根一级 = 技能名）；跨级跳转靠它，浏览器不画自己的上级行。 */}
            <View style={styles.pathWrap}>
                <VfsPathCard rootLabel={props.title} crumbs={fm.crumbs} onGoTo={fm.goTo} />
            </View>
            {/* 路径由路径卡片承载、批量顶栏与操作胶囊由 BatchMode 承接：管理器以 actionsInHost 运行。 */}
            <VfsFileManager fm={fm} actionsInHost bottomInset={batchInset} />
            {/* 统一多选框架：长按进入 → 顶栏「已选 N 项」+ 全选、返回键退出；底部胶囊 移动/删除。 */}
            <BatchMode
                selection={selection}
                allIds={rowIds}
                actions={VfsBatchBridge.capsuleActions(fm)}
                testIDPrefix="skill-detail-batch"
                top="stack-header"
                header={{title: props.title, action: props.headerAction}}
            />
        </View>
    );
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
    // 路径卡片根标签与标题同名（对齐项目工作区「根显示项目名」的定法）。
    const skillTitle = item?.displayName ?? name;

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
    // 顶栏（普通态 + 多选态）由 BatchMode 的 stack-header 槽唯一写 override；本 hook 只管
    // 系统返回：子目录逐级上翻、根目录放行（退出本页），头部返回键不接管（exitFromHeader，
    // 与「全部文件」页同口径——侧滑保持，子目录时侧滑 = 上翻）。
    useVfsBackNavigation(fileRef, navigation, {exitFromHeader: true});

    const onScreenFocus = useCallback(() => {
        reload().catch(() => undefined);
    }, [reload]);
    useFocusEffect(onScreenFocus);

    // 技能目录在单树上的绝对路径：按业务编号经核心层 VfsRoots 取技能根再 join 名字（单源，不自拼）。
    // 渲染期同步解包，解不开（路由参数非法）按路径错误处理：回落空态，不在渲染期抛异常。
    const joined = Path.join(VfsRoots.skillRoot(domain, projectId), name);
    const skillRoot = joined.ok ? joined.value : null;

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
                title={skillTitle}
                headerAction={headerAction}
                vfs={vfs}
                rootPath={skillRoot}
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
    fill: {flex: 1},
    center: {justifyContent: 'center'},
    // 与「全部文件」页（GlobalTemplateScreen）同款：路径卡片的左右留白与上下留白。
    pathWrap: {paddingHorizontal: 5, paddingTop: 6},
});
