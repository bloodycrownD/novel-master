import type {
    PreviewFileSelection,
    WorkplaceListRowDto,
} from "@shared/ipc-types";

/**
 * 用 worktree 文件行校验已打开预览 tab：不在列表中的文件标为已删除。
 *
 * 统一路径模型下路径全局唯一，本次 reload 的 rows 只覆盖当前面板根子树——
 * 其他子树打开的 tab 不受本次校验影响（一律按「路径命中 rows 才恢复未删态」
 * 处理，rootPath 之外的 tab 保持现状）。
 */
// nm-style: keep-public — 预览 tab 状态映射语义族成员（reload 行校验未删态）：纯映射规则由单测直接对拍，ShellNavProvider 的 setter 回调是唯一生产触点。
export function syncPreviewTabsWithFileRows( tabs: PreviewFileSelection[], rows: WorkplaceListRowDto[] ): PreviewFileSelection[] {
    const filePaths = new Set( rows.filter((row) => row.kind === "file").map((row) => row.path) );
    let changed = false;
    const next = tabs.map((tab) => {
        if (filePaths.has(tab.path)) {
            if (tab.isDeleted) {
                changed = true;
                return { ...tab, isDeleted: false };
            }
            return tab;
        }
        if (tab.isDeleted) {
            return tab;
        }
        changed = true;
        return { ...tab, isDeleted: true };
    });
    return changed ? next : tabs;
}

/**
 * 将指定路径及其子路径下的预览 tab 标为已删除（保留 tab，不关闭）。
 */
// nm-style: keep-public — 预览 tab 状态映射语义族成员（删除路径的墓碑标记）：与 syncPreviewTabsWithFileRows 同一张表上的成对映射，纯规则由单测直接对拍。
export function markPreviewTabsDeletedUnderPathInList( tabs: PreviewFileSelection[], path: string ): PreviewFileSelection[] {
    let changed = false;
    const next = tabs.map((tab) => {
        if (tab.path !== path && !tab.path.startsWith(`${path}/`)) {
            return tab;
        }
        if (tab.isDeleted) {
            return tab;
        }
        changed = true;
        return { ...tab, isDeleted: true };
    });
    return changed ? next : tabs;
}
