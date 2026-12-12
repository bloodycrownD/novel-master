/**
 * Session workplace 子树的 live file heads 与路径换算（检查点 capture / 回滚恢复共用）。
 *
 * 检查点覆盖范围收窄为会话 workplace 子树（含 workplace/tmp，spec §3.2）——会话
 * meta/ 不参与 capture，也不参与回滚的任何 live 集合；payload 里的相对路径与
 * 「树内绝对路径」的换算基准由本模块的 {@link SessionFiles.workplaceRoot} 承载，
 * 恢复一律按「锚点会话前缀 + 相对路径」拼回。
 *
 * @module domain/manager/message-checkpoint/list-session-files
 */

import { assert } from "@/api/common/assert.js";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { Path } from "@/api/common/path.js";
import { CheckpointPayload, type CheckpointPayloadRecord } from "../../component/message-checkpoint/checkpoint-payload.js";
import type { SessionFileHead } from "../../model/message-checkpoint/message-checkpoint.js";

/**
 * Session workplace 子树读口与路径换算（原 SessionFiles 对象字面量补成类——对象装配拍板②）。
 *
 * 纯路径换算与子树扫描 helper，方法签名里的 entryRepo 由调用方按所在连接 / 事务传入
 * （本类不持连接、不经登记表取依赖），两端与核心包测试十余处以 `SessionFiles.xxx`
 * 静态形态消费，故补成静态类而非登记内部行（偏离已记）。
 */
export class SessionFiles {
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
    static async listHeads(entryRepo: VfsEntryRepository, projectId: string, sessionId: string): Promise<SessionFileHead[]> {
        const heads = await entryRepo.listFileHeadsUnderPrefix(SessionFiles.workplaceRoot(projectId, sessionId));
        return heads.map((head) => ({
            path: head.path,
            headVersion: head.headVersion,
        }));
    }

    /**
   * 一次 workplace 子树扫描 + 紧凑记录编码（capture / backfill / fork 播种共用）。
   *
   * @returns 空树返回 `null`（capture 空树不建点、backfill 不算「确认无空窗」）。
   */
    static async encodeRecord(entryRepo: VfsEntryRepository, projectId: string, sessionId: string): Promise<CheckpointPayloadRecord | null> {
        const heads = await SessionFiles.listHeads(entryRepo, projectId, sessionId);
        if (heads.length === 0) {
            return null;
        }
        const root = SessionFiles.workplaceRoot(projectId, sessionId);
        return CheckpointPayload.encode(heads.map((head) => ({ path: head.path.slice(root.length + 1), version: head.headVersion })));
    }
}
