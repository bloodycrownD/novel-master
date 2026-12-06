/**
 * Workspace 树 DnD 纯逻辑：自定义 MIME 移动、目标路径解析。
 *
 * 路径算法已归还核心层（vfs-path-interface §5.3/§5.4）：移动目的地 = `ipcVfsPath`
 * join、自/后代检测 = `ipcVfsPath` hasPrefix（见 workspace-batch-dnd）；落点目录
 * 只做「落点是哪一行」的选择，文件行读 DTO 带出的 `parentPath`，不再自己截取。
 */
import type { WorkplaceListRowDto } from "@shared/ipc-types";

/** 树内 VFS 路径拖动 MIME（与 spec 钉死一致）。 */
export const NM_VFS_PATHS_MIME = "application/x-nm-vfs-paths";

type VfsDragPayload = {
    readonly paths: readonly string[];
};

export function encodeVfsDragPayload(paths: readonly string[]): string {
    return JSON.stringify({ paths: [...paths] } satisfies VfsDragPayload);
}

export function decodeVfsDragPayload(raw: string): VfsDragPayload | null {
    try {
        const parsed = JSON.parse(raw) as unknown;
        if (
            parsed == null ||
            typeof parsed !== "object" ||
            !Array.isArray((parsed as VfsDragPayload).paths)
        ) {
            return null;
        }
        const paths = (parsed as VfsDragPayload).paths.filter(
            (p): p is string => typeof p === "string" && p.length > 0,
        );
        return paths.length > 0 ? { paths } : null;
    } catch {
        return null;
    }
}

/**
 * drop 落点目录（WorkspaceTree 三处拖拽回调共用）：目录行 → 该目录；文件行 →
 * DTO 带出的父目录；空白 → `/`。它是「落点是哪一行」的选择而非路径算法（spec
 * vfs-path-interface §5.1），文件行不自己截取路径。
 */
export function resolveDropTargetDir( row: WorkplaceListRowDto | null ): string {
    if (row == null) {
        return "/";
    }
    if (row.kind === "dir") {
        return row.path;
    }
    return row.parentPath;
}
