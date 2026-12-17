/**
 * 文件浏览器的目录导航与列表状态子 hook：currentPath / rows / loading 与 reload
 * 数据流（含过期结果丢弃）。只在编排壳 useVfsFileManager 内调用。
 */
import {useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction} from 'react';
import {Path} from '@novel-master/core/common';
import {ToastMessage} from '@/lib/errors/toast-message';
import type {ToastOptions} from '@/ui/toast/toast-context';
import {coreT} from '@/lib/utils/i18n/core';
import {Container} from '@/lib/container';
import {type MappedVfsRow} from '@/lib/model/vfs/vfs-row';

/** {@link useVfsDirNavigation} 的参数：浏览边界根由壳传入。 */
export type UseVfsDirNavigationParams = {
    readonly workplaceRootPath?: string;
    readonly root: string;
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
};

// nm-style: keep-public — spec D 节的子 hook 拆分：currentPath/rows/loading 与 reload 序号 ref 各自成状态边界，壳内单点调用是编排壳既定形态；内联回壳会合并 useCallback 依赖图、扩大重挂语义（T-M11）敏感面
export function useVfsDirNavigation(p: UseVfsDirNavigationParams): VfsDirNavigation {
    const {workplaceRootPath, root, showToast, onDirectoryChange} = p;
    const [currentPath, setCurrentPath] = useState(root);
    const [rows, setRows] = useState<MappedVfsRow[]>([]);
    const [loading, setLoading] = useState(true);
    const reloadSeqRef = useRef(0);
    // 服务经登记表现取（render body / 事件回调内不缓存，换代后自然读新代）。
    const reloadRows = useCallback(async () => {
        return Container.get('vfsList').reloadRows({workplaceRootPath, path: currentPath});
    }, [workplaceRootPath, currentPath]);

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

    /** 规则改动后的重拉：规则快照已随核心包删除，这里就是一次普通重拉。 */
    const reloadAfterRuleChange = useCallback(async () => {
        await reload();
    }, [reload]);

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
    };
}
