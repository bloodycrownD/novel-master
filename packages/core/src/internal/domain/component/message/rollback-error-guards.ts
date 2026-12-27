/**
 * Session 回滚专用错误守卫：按 key 判定 AppError，沿 cause 链逐层查。
 *
 * 两个 key（116006 / 116007）与 `details.missingLogicalPaths` 的读法是
 * SESSION_FS 回滚域自己的知识——检测侧由 `MissingRevisions.findPointers` 产出
 * missing 列表，降级语义由 restore-path 承载；判定住在本域，通用域判定仍走
 * errors/guards.ts 的 `ErrorGuards.domainOf` / `ErrorGuards.inDomain`。
 *
 * @module domain/component/message/rollback-error-guards
 */

import { AppErrorOps } from "@/api/common/errors/app-error.js";

export const RollbackErrorGuards = {
    /**
     * 判断错误是否可降级为仅截断消息（含 cause 链）。
     *
     * @remarks 当 error 或其 cause 链中存在 `SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED` 时返回 true；
     * visited 拦住自引用与多节点环，环上停在重复进入的节点。
     *
     * nm-style: keep-public — mobile 回滚降级分支的跨包公共入口（api/session-fs 转发），不能内联。
     */
    isVfsDegradable(error: unknown): boolean {
        const visited = new Set<unknown>();
        for (let cur: unknown = error; typeof cur === "object" && cur !== null && !visited.has(cur); cur = (cur as {cause?: unknown}).cause) {
            visited.add(cur);
            if (AppErrorOps.is(cur, "SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED")) {
                return true;
            }
        }
        return false;
    },
} as const;
