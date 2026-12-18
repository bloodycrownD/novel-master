/**
 * Session workplace 子树的 live file heads 与路径换算（检查点 capture / 回滚恢复共用）。
 *
 * 检查点覆盖范围收窄为会话 workplace 子树（含 workplace/tmp）——会话
 * meta/ 不参与 capture，也不参与回滚的任何 live 集合；payload 里的相对路径与
 * 「树内绝对路径」的换算基准由本模块的 {@link SessionFiles.workplaceRoot} 承载，
 * 恢复一律按「锚点会话前缀 + 相对路径」拼回。
 *
 * @module domain/manager/message-checkpoint/list-session-files
 */

import { assert } from "@/api/common/util/assert.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { Path } from "@/api/common/util/path.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { CheckpointPayload, type CheckpointPayloadRecord } from "../../component/message-checkpoint/checkpoint-payload-codec.js";
import type { SessionFileHead } from "../../model/message-checkpoint/message-checkpoint.js";

/**
 * Session workplace 子树读口与路径换算。
 *
 * 登记内部行 sessionFiles：事务内实例经 scope.get("sessionFiles") 取，仓储绑定事务
 * 连接；事务外经 CoreContainer 取，仓储走当代连接。`workplaceRoot` / `workplacePath`
 * 是不碰仓储的纯路径换算，保持静态成员。
 */
export class SessionFiles extends BaseManager {
    protected readonly row = "sessionFiles";

    /**
   * 会话 workplace 子树根（capture 扫描谓词与相对路径的绝对化基准）。
   */
    static workplaceRoot(projectId: string, sessionId: string): string {
        return VfsRoots.sessionWorkplace(projectId, sessionId);
    }

    /**
   * 会话 workplace 内相对路径 → 树内绝对路径（按记录恢复时的拼接）。
   */
    static workplacePath(projectId: string, sessionId: string, relativePath: string): string {
        const joined = Path.join(SessionFiles.workplaceRoot(projectId, sessionId), relativePath);
        // nm-throw: keep — payload 相对路径由 encode 侧对真实路径切片产生（无 `..` 段），
        // join 失败属脏数据不变量破坏，走断言通道不占业务错误码。
        assert(joined.ok, `[invariant] checkpoint payload path escapes workplace root: ${relativePath}`);
        return joined.value;
    }

    /**
   * Scans the session workplace subtree for file entries（entry_kind='file' 谓词在
   * mapper 语句内，目录行不入结果；excludes empty directories）。
   */
    // nm-style: keep-public — SessionFiles 读口：encodeRecord 与 rollback-flow 空目标护栏共用，事务内外同一方法。
    async listHeads(projectId: string, sessionId: string): Promise<Result<SessionFileHead[], AppError>> {
        const entryRepository = this.container.get("vfsEntryRepository");
        const heads = await entryRepository.queryByPrefix({ pathPrefix: SessionFiles.workplaceRoot(projectId, sessionId), entryKind: "file" });
        if (!heads.ok) {
            return Result.err(heads.error);
        }
        return Result.ok(heads.value.map((head) => ({ path: head.path, headVersion: head.version })));
    }

    /**
     * 一次 workplace 子树扫描 + 紧凑记录编码（capture / fork 播种共用）。
     *
     * @returns 空树返回 `Ok(null)`（capture 空树不建点）。
     */
    // nm-style: keep-public — SessionFiles 编码入口：capture 与 fork/copy 播种经容器行取事务内实例调用，方法体是一次子树扫描 + 编码。
    async encodeRecord(projectId: string, sessionId: string): Promise<Result<CheckpointPayloadRecord | null, AppError>> {
        const heads = await this.listHeads(projectId, sessionId);
        if (!heads.ok) {
            return Result.err(heads.error);
        }
        if (heads.value.length === 0) {
            return Result.ok(null);
        }
        const root = SessionFiles.workplaceRoot(projectId, sessionId);
        return Result.ok(CheckpointPayload.encode(heads.value.map((head) => ({ path: head.path.slice(root.length + 1), version: head.headVersion }))));
    }
}
