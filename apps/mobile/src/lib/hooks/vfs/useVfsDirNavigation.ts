/**
 * 文件浏览器的目录导航与列表状态子 hook：currentPath / rows / loading 与 reload
 * 数据流（含过期结果丢弃、面包屑名字缓存、会话规则快照刷新）。只在编排壳
 * useVfsFileManager 内调用。
 */
import {useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction} from 'react';
import {Path} from '@novel-master/core/common';
import {ToastMessage} from '@/lib/errors/toast-message';
import type {ToastOptions} from '@/ui/toast/toast-context';
import {coreT} from '@/lib/infra/i18n/core';
import {VfsRepositoryApi} from '@/lib/service/vfs/impl/vfs-repository.service';
import {RuntimeHolder} from '@/lib/service/runtime-holder';
import {VfsListManager} from '@/lib/service/vfs/impl/vfs-list.service';
import {type MappedVfsRow} from '@/lib/model/vfs/vfs-row';
import {type VfsServiceHandle, type WorkplaceHandle} from '@/lib/service/files/port/files.port';

/** {@link useVfsDirNavigation} 的参数：单树服务句柄与浏览边界根由壳传入。 */
export type UseVfsDirNavigationParams = {
    readonly vfs: VfsServiceHandle;
    readonly workplace?: WorkplaceHandle;
    readonly root: string;
    /** 会话子树才有：refreshSnapshotQuiet 只在会话子树刷新规则快照。 */
    readonly sessionId?: string;
    readonly showToast: (message: string, options?: ToastOptions) => void;
    readonly onDirectoryChange?: () => void;
};

/** 目录导航与列表状态：编排壳组装 Controller 的原料。 */
export type VfsDirNavigation = {
    readonly currentPath: string;
    readonly setCurrentPath: (path: string) => void;
    readonly rows: MappedVfsRow[];
    readonly setRows: Dispatch<SetStateAction<MappedVfsRow[]>>;
    readonly loading: boolean;
    readonly canGoUp: boolean;
    readonly goUp: () => void;
    readonly reload: () => Promise<void>;
    /** 静默刷新：不置 loading，逐行对比只替换有变化的行（纳入切换后刷徽标用）。 */
    readonly reloadQuiet: () => Promise<void>;
    readonly reloadVfsListOnly: () => Promise<void>;
    readonly reloadAfterRuleChange: () => Promise<void>;
    readonly refreshSnapshotQuiet: () => Promise<void>;
    /** 面包屑名字缓存（ref 内的 Map，跨 reload 逐段累积）。 */
    readonly labelByPath: Map<string, string>;
};

// nm-style: keep-public — spec D 节的子 hook 拆分：currentPath/rows/loading 与 labelByPath 缓存 ref、reload 序号 ref 各自成状态边界，壳内单点调用是编排壳既定形态；内联回壳会合并 useCallback 依赖图、扩大重挂语义（T-M11）敏感面
export function useVfsDirNavigation(p: UseVfsDirNavigationParams): VfsDirNavigation {
    const {workplace, root, sessionId, showToast, onDirectoryChange} = p;
    const [currentPath, setCurrentPath] = useState(root);
    const [rows, setRows] = useState<MappedVfsRow[]>([]);
    const [loading, setLoading] = useState(true);
    const workplaceRef = useRef(workplace);
    const reloadSeqRef = useRef(0);
    // 面包屑名字缓存：无 workplace 宿主每次 list 的合成目录行携带 label（项目名/
    // 会话名），逐段累积，供顶栏路径展示替换 UUID；只影响展示，不参与导航。
    // 有 workplace 的工作区子树走 listDir 不带 label，路径展示用路径末段。
    const labelByPathRef = useRef(new Map<string, string>());
    // core 服务对象由 holder 现取（工厂每次返回同配置新实例，身份无语义）；
    // workplace 的在场判定与根路径仍来自句柄 prop。
    const reloadRows = useCallback(async () => {
        const rt = RuntimeHolder.get();
        return VfsListManager.reloadRows({vfs: rt.vfs(), workplace: workplaceRef.current != null ? rt.workplace(workplaceRef.current.rootPath) : null, path: currentPath, labelByPath: labelByPathRef.current});
    }, [currentPath]);

    useEffect(() => {
        setCurrentPath(root);
    }, [root]);

    useEffect(() => {
        onDirectoryChange?.();
    }, [currentPath, onDirectoryChange]);

    const goUp = useCallback(() => {
        // 父目录取核心层 dirname 原始值（根返回自身）：parentLogicalPath 把根收敛成
        // null，会让一级子目录回不了根（M8 用例锁的就是这条回根路径）。
        const parent = Path.dirname(currentPath);
        if (parent.ok && parent.value !== currentPath) {
            setCurrentPath(parent.value);
        }
    }, [currentPath]);

    /**
     * 每次刷新领一个序号，只有最新一次的结果才落到 rows / loading：切换目录时旧目录
     * 的在途请求回来后会被丢弃，不会把旧内容写进新路径（也不靠在途去重吞掉新请求）。
     */
    const reload = useCallback(async () => {
        const seq = ++reloadSeqRef.current;
        setLoading(true);
        try {
            const loaded = await reloadRows();
            if (seq !== reloadSeqRef.current) {
                return;
            }
            if (!loaded.ok) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.load_failed"}), loaded.error), {kind: 'error'});
                return;
            }
            setRows(loaded.value);
        } finally {
            if (seq === reloadSeqRef.current) {
                setLoading(false);
            }
        }
    }, [reloadRows, showToast]);

    /**
     * 静默刷新：不置 loading、不整表替换——重新取一次列表后逐行对比，内容没变的行保留原对象，
     * 只有真变了的行（例如纳入切换后的徽标 / 副标题）会触发重渲染，列表不闪、不跳。
     * 逐行 diff 不补新行、不摘被删行：仅用于行集合不变的行状态刷新，行集合会变时走 reload。
     */
    const reloadQuiet = useCallback(async () => {
        const seq = ++reloadSeqRef.current;
        const loaded = await reloadRows();
        if (seq !== reloadSeqRef.current) {
            return;
        }
        if (!loaded.ok) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.load_failed"}), loaded.error), {kind: 'error'});
            return;
        }
        const nextByPath = new Map(loaded.value.map(row => [row.path, row]));
        setRows(prev =>
            prev.map(row => {
                const next = nextByPath.get(row.path);
                if (next == null) {
                    return row;
                }
                const unchanged = row.subtitle === next.subtitle && row.ruleEnabled === next.ruleEnabled && row.inclusionMode === next.inclusionMode && row.badge?.label === next.badge?.label && row.badge?.tone === next.badge?.tone;
                return unchanged ? row : next;
            }),
        );
    }, [reloadRows, showToast]);

    /** 刷新会话规则快照（session 域才有；失败静默，不阻断列表刷新）。 */
    const refreshSnapshotQuiet = useCallback(async () => {
        const current = workplaceRef.current;
        if (sessionId == null || current == null) {
            return;
        }
        try {
            await VfsRepositoryApi.refreshRuleSnapshot({sessionId, rootPath: current.rootPath});
        } catch {
            // ignore
        }
    }, [sessionId]);

    const reloadAfterRuleChange = useCallback(async () => {
        await reload();
        await refreshSnapshotQuiet();
    }, [reload, refreshSnapshotQuiet]);

    const reloadVfsListOnly = useCallback(async () => {
        await reload();
    }, [reload]);

    useEffect(() => {
        reload().catch(() => undefined);
    }, [reload]);

    return {
        currentPath,
        setCurrentPath,
        rows,
        setRows,
        loading,
        canGoUp: currentPath !== root,
        goUp,
        reload,
        reloadQuiet,
        reloadVfsListOnly,
        reloadAfterRuleChange,
        refreshSnapshotQuiet,
        labelByPath: labelByPathRef.current,
    };
}
