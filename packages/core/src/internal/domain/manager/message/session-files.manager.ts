/**
 * Session workplace 子树根的路径换算。
 *
 * 检查点覆盖范围为会话 workplace 子树（含 workplace/tmp）；payload 相对路径与
 * 树内绝对路径的换算基准由 {@link SessionFilesManager.workplaceRoot} 承载。
 *
 * @module domain/manager/message/session-files.manager
 */

import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/** Session workplace 子树根。 */
export class SessionFilesManager extends BaseManager {
    protected readonly row = "sessionFilesManager";

    /** 会话 workplace 子树根。 */
    static workplaceRoot(projectId: string, sessionId: string): string {
        return VfsRoots.sessionWorkplace(projectId, sessionId);
    }
}
