/**
 * VFS 文件浏览器的批量多选状态：通用多选机（useBatchSelection）+ 长按进入 +
 * 当前目录全选切换。全选的范围是当前目录的行集合（rowPaths 由编排壳传入）。
 * 批量移动的目标目录选择是独立页（VfsMoveTarget），入口经编排壳的
 * onMoveToTarget 回调导航，本状态机不再持有弹窗开关。
 */
import {useCallback, useMemo, useState} from 'react';
import {useBatchSelection} from '@/lib/hooks/vfs/use-batch-selection';
import type {VfsBatchState} from '@/lib/model/vfs/vfs-batch';

// nm-style: keep-public — VFS 批量多选状态机的 hook 边界，单点是消费 hook 的正常形态
export function useVfsBatch({rowPaths, canSelect}: {rowPaths: readonly string[]; canSelect: boolean}): VfsBatchState {
    const {active, selectedIds, isSelected, enter, exit: exitSelection, toggle, selectRange} = useBatchSelection();

    const allSelected = active && rowPaths.length > 0 && rowPaths.every(path => selectedIds.has(path));

    const selectAll = useCallback(() => {
        selectRange(allSelected ? [] : rowPaths);
    }, [allSelected, selectRange, rowPaths]);

    // exitSelection 是 useBatchSelection 里的稳定引用：exit 不随勾选变化换身份，
    // 宿主以 batch.exit 作 effect 依赖（返回逐级退出、blur 收起弹层）才不会误触发。
    const exit = useCallback(() => {
        exitSelection();
    }, [exitSelection]);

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
            exit,
            toggle,
            selectAll,
            longPress,
            isSelected,
        }),
        [active, selectedIds, allSelected, canSelect, exit, toggle, selectAll, longPress, isSelected],
    );
}
