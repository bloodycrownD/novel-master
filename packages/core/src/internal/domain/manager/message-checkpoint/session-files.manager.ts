/**
 * Session workplace 子树的 live file heads 与路径换算。
 *
 * 检查点覆盖范围为会话 workplace 子树（含 workplace/tmp）；payload 相对路径与
 * 树内绝对路径的换算基准由 {@link SessionFilesManager.workplaceRoot} 承载。
 *
 * @module domain/manager/message-checkpoint/session-files.manager
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Path } from "@/api/common/util/path.js";
import { assert } from "@/api/common/util/assert.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { CheckpointPayload, type CheckpointPayloadRecord } from "../../component/message-checkpoint/checkpoint-payload-codec.js";
import type { SessionFileHead } from "../../model/message-checkpoint/message-checkpoint.js";

/** Session workplace 子树读口与路径换算。 */
export class SessionFilesManager extends BaseManager {
    protected readonly row = "sessionFilesManager";

    private get vfsEntryRepository() { return this.container.get("vfsEntryRepository"); }

    /** 会话 workplace 子树根。 */
    static workplaceRoot(projectId: string, sessionId: string): string {
        return VfsRoots.sessionWorkplace(projectId, sessionId);
    }

    /** 会话 workplace 内相对路径 → 树内绝对路径。 */
    static workplacePath(projectId: string, sessionId: string, relativePath: string): string {
        const joined = Path.join(SessionFilesManager.workplaceRoot(projectId, sessionId), relativePath);
        // payload 相对路径来自 encode 对真实路径的切片，不含 ..；join 失败说明记录损坏，走不变量断言。
        assert(joined.ok, `[invariant] checkpoint payload path escapes workplace root: ${relativePath}`);
        return joined.value;
    }

    /** 扫描 workplace 子树内的文件 head（不含目录行）。 */
    async listHeads(projectId: string, sessionId: string): Promise<Result<SessionFileHead[], AppError>> {
        const heads = await this.vfsEntryRepository.queryByPrefix(SessionFilesManager.workplaceRoot(projectId, sessionId), "file");
        if (!heads.ok) {
            return Result.err(heads.error);
        }
        return Result.ok(heads.value.map((head) => ({ path: head.path, headVersion: head.version })));
    }

    /** 一次 workplace 子树扫描 + 紧凑记录编码；空树返回 null。 */
    async encodeRecord(projectId: string, sessionId: string): Promise<Result<CheckpointPayloadRecord | null, AppError>> {
        const root = SessionFilesManager.workplaceRoot(projectId, sessionId);
        const heads = await this.vfsEntryRepository.queryByPrefix(root, "file");
        if (!heads.ok) {
            return Result.err(heads.error);
        }
        if (heads.value.length > 0) {
            const entries = heads.value.map((head) => ({ path: head.path.slice(root.length + 1), version: head.version }));
            return Result.ok(CheckpointPayload.encode(entries));
        }
        return Result.ok(null);
    }
}
