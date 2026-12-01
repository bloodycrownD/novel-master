/**
 * VFS 文件浏览器的批量多选状态：通用多选机（useBatchSelection）+ 长按进入；
 * 批量移动的目标目录选择器开关也挂在这里（同属批量态）。
 */
import {useCallback, useMemo, useState} from 'react';
import {useBatchSelection} from './use-batch-selection';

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
    const {active, selectedIds, isSelected, enter, exit: exitSelection, toggle, selectRange} = useBatchSelection();
    const [movePickerOpen, setMovePickerOpen] = useState(false);

    // exitSelection 是 useBatchSelection 里的稳定引用：exit 不随勾选变化换身份，
    // 宿主以 batch.exit 作 effect 依赖（返回逐级退出、blur 收起弹层）才不会误触发。
    const exit = useCallback(() => {
        exitSelection();
        setMovePickerOpen(false);
    }, [exitSelection]);

    const longPress = useCallback((path: string) => {
        if (!active) {
            // 长按进入批量态，并把按中的那一项勾上。
            enter();
            selectRange([path]);
            return;
        }
        toggle(path);
    }, [active, enter, selectRange, toggle]);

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
