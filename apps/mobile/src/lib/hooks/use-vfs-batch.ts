/**
 * VFS 文件浏览器的批量多选状态机：长按进入并勾选、点按切换、退出清空；
 * 批量移动的目标目录选择器开关也挂在这里（同属批量态）。
 */
import {useCallback, useMemo, useState} from 'react';

export type VfsBatchState = {
    readonly active: boolean;
    readonly selectedIds: ReadonlySet<string>;
    readonly selectedCount: number;
    /** 批量移动目标目录选择器是否打开。 */
    readonly movePickerOpen: boolean;
    readonly exit: () => void;
    readonly toggle: (path: string) => void;
    /** 长按：进入多选并勾选该项（已在多选则仅切换勾选）。 */
    readonly longPress: (path: string) => void;
    readonly isSelected: (path: string) => boolean;
    readonly setMovePickerOpen: (open: boolean) => void;
};

// nm-style: keep-public — VFS 批量多选状态机的 hook 边界，单点是消费 hook 的正常形态
export function useVfsBatch(): VfsBatchState {
    const [active, setActive] = useState(false);
    const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
    const [movePickerOpen, setMovePickerOpen] = useState(false);

    const exit = useCallback(() => {
        setActive(prev => (prev ? false : prev));
        setSelectedIds(prev => (prev.size === 0 ? prev : new Set()));
        setMovePickerOpen(false);
    }, []);

    const toggle = useCallback((path: string) => {
        setSelectedIds(prev => {
            const next = new Set(prev);
            if (next.has(path)) {
                next.delete(path);
            } else {
                next.add(path);
            }
            return next;
        });
    }, []);

    const longPress = useCallback((path: string) => {
        setActive(prevActive => {
            if (!prevActive) {
                setSelectedIds(new Set([path]));
                return true;
            }
            setSelectedIds(prev => {
                const next = new Set(prev);
                if (next.has(path)) {
                    next.delete(path);
                } else {
                    next.add(path);
                }
                return next;
            });
            return prevActive;
        });
    }, []);

    const isSelected = useCallback((path: string) => selectedIds.has(path), [selectedIds]);

    return useMemo(
        () => ({
            active,
            selectedIds,
            selectedCount: selectedIds.size,
            movePickerOpen,
            exit,
            toggle,
            longPress,
            isSelected,
            setMovePickerOpen,
        }),
        [active, selectedIds, movePickerOpen, exit, toggle, longPress, isSelected],
    );
}
