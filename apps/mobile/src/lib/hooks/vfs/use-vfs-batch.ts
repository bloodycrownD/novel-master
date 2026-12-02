/**
 * VFS 文件浏览器的批量多选状态：通用多选机（useBatchSelection）+ 长按进入 +
 * 当前目录全选切换；批量移动的目标目录选择器开关也挂在这里（同属批量态）。
 * 全选的范围是当前目录的行集合（rowPaths 由编排壳传入）。
 */
import {useCallback, useMemo, useState} from 'react';
import {useBatchSelection} from '@/lib/hooks/vfs/use-batch-selection';

export type VfsBatchState = {
    readonly active: boolean;
    readonly selectedIds: ReadonlySet<string>;
    readonly selectedCount: number;
    /** 当前目录行已全部勾选：全选开关此时按下即取消全选（空目录不算全选）。 */
    readonly allSelected: boolean;
    /** 是否允许进入批量态（只读场景 false，长按不进批量）。 */
    readonly canSelect: boolean;
    /** 批量移动目标目录选择器是否打开。 */
    readonly movePickerOpen: boolean;
    readonly exit: () => void;
    readonly toggle: (path: string) => void;
    /** 全选 / 取消全选切换：已全选时清空，否则勾选当前目录全部行。 */
    readonly selectAll: () => void;
    /** 标签行多选按钮的入口：不勾任何行只进批量态；canSelect 为 false 时 no-op。 */
    readonly enterBatch: () => void;
    /** 长按：进入多选并勾选该项（已在多选则仅切换勾选）；canSelect 为 false 时 no-op。 */
    readonly longPress: (path: string) => void;
    readonly isSelected: (path: string) => boolean;
    readonly setMovePickerOpen: (open: boolean) => void;
};

// nm-style: keep-public — VFS 批量多选状态机的 hook 边界，单点是消费 hook 的正常形态
export function useVfsBatch({rowPaths, canSelect}: {rowPaths: readonly string[]; canSelect: boolean}): VfsBatchState {
    const {active, selectedIds, isSelected, enter, exit: exitSelection, toggle, selectRange} = useBatchSelection();
    const [movePickerOpen, setMovePickerOpen] = useState(false);

    const allSelected = active && rowPaths.length > 0 && rowPaths.every(path => selectedIds.has(path));

    const selectAll = useCallback(() => {
        selectRange(allSelected ? [] : rowPaths);
    }, [allSelected, selectRange, rowPaths]);

    // exitSelection 是 useBatchSelection 里的稳定引用：exit 不随勾选变化换身份，
    // 宿主以 batch.exit 作 effect 依赖（返回逐级退出、blur 收起弹层）才不会误触发。
    const exit = useCallback(() => {
        exitSelection();
        setMovePickerOpen(false);
    }, [exitSelection]);

    const enterBatch = useCallback(() => {
        if (!canSelect) {
            return;
        }
        enter();
    }, [canSelect, enter]);

    const longPress = useCallback((path: string) => {
        if (!canSelect) {
            return;
        }
        if (!active) {
            // 长按进入批量态，并把按中的那一项勾上。
            enter();
            selectRange([path]);
            return;
        }
        toggle(path);
    }, [canSelect, active, enter, selectRange, toggle]);

    return useMemo(
        () => ({
            active,
            selectedIds,
            selectedCount: selectedIds.size,
            allSelected,
            canSelect,
            movePickerOpen,
            exit,
            toggle,
            selectAll,
            enterBatch,
            longPress,
            isSelected,
            setMovePickerOpen,
        }),
        [active, selectedIds, allSelected, canSelect, movePickerOpen, exit, toggle, selectAll, enterBatch, longPress, isSelected],
    );
}
