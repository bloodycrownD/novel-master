/**
 * VFS 文件浏览器批量多选状态机的状态契约（hook 实现住
 * `lib/hooks/vfs/use-vfs-batch`；通用多选机在 useBatchSelection）。
 */
export type VfsBatchState = {
    readonly active: boolean;
    readonly selectedIds: ReadonlySet<string>;
    readonly selectedCount: number;
    /** 当前目录行已全部勾选：全选开关此时按下即取消全选（空目录不算全选）。 */
    readonly allSelected: boolean;
    /** 是否允许进入批量态（只读场景 false，长按不进批量）。 */
    readonly canSelect: boolean;
    readonly exit: () => void;
    readonly toggle: (path: string) => void;
    /** 全选 / 取消全选切换：已全选时清空，否则勾选当前目录全部行。 */
    readonly selectAll: () => void;
    /** 长按：进入多选并勾选该项（已在多选则仅切换勾选）；canSelect 为 false 时 no-op。 */
    readonly longPress: (path: string) => void;
    readonly isSelected: (path: string) => boolean;
};
