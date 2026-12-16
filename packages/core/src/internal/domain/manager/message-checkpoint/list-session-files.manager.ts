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
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { Path } from "@/api/common/path.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import { CheckpointPayload, type CheckpointPayloadRecord } from "../../component/message-checkpoint/checkpoint-payload.js";
import type { SessionFileHead } from "../../model/message-checkpoint/message-checkpoint.js";

/**
 * Session workplace 子树读口与路径换算（原静态类补成行实例类，对象装配拍板② + D.1）。
 *
 * 登记内部行 sessionFiles：`listHeads` / `encodeRecord` 事务内外都有调用（backfill
 * 段 1 事务外、capture / fork 播种事务内）→ 各写公开形态（取内部行 repos 的环境连接）、
 * `InTransaction` 形态（回调取件口）与二者共用的 private Via（D.1 第 3 条）；
 * `workplaceRoot` / `workplacePath` 是不碰仓储的纯路径换算，保持静态成员。
 */
export class SessionFiles {
    /** 事务外形态的取件口（内部行 repos 的环境连接，与调用方原直传 entry repo 同一取法）。 */
    private get repos() { return CoreContainer.get("repos"); }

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
   * mapper 语句内，目录行不入结果；excludes empty directories）。事务外形态。
   */
    // nm-style: keep-public — D.1 三方法形态的公开腿：事务外调用方经内部行 repos 取件口消费，与事务内腿成对保留。
    async listHeads(projectId: string, sessionId: string): Promise<SessionFileHead[]> {
        return this.listHeadsVia(this.repos, projectId, sessionId);
    }

    /** 事务内形态：capture / 回滚 / fork 播种等事务回调调用方经回调取件口取仓储。 */
    // nm-style: keep-public — D.1 三方法形态的事务内腿：调用方在回调里传 tx 取件口，与公开腿成对保留。
    async listHeadsInTransaction(repos: TxRepositories, projectId: string, sessionId: string): Promise<SessionFileHead[]> {
        const heads = this.listHeadsVia(repos, projectId, sessionId);
        return heads;
    }

    /** 两形态共用体：取件那行在体内取（D.1 第 3 条 Via）。 */
    private async listHeadsVia(repos: TxRepositories, projectId: string, sessionId: string): Promise<SessionFileHead[]> {
        const entryRepo = repos.get(SqliteVfsEntryRepository);
        const heads = await entryRepo.listFileHeadsUnderPrefix(SessionFiles.workplaceRoot(projectId, sessionId));
        return heads.map((head) => ({
            path: head.path,
            headVersion: head.headVersion,
        }));
    }

    /**
   * 一次 workplace 子树扫描 + 紧凑记录编码（capture / backfill / fork 播种共用）。事务外形态。
   *
   * @returns 空树返回 `null`（capture 空树不建点、backfill 不算「确认无空窗」）。
   */
    // nm-style: keep-public — D.1 三方法形态的公开腿：事务外 backfill / 导入链消费，与事务内腿成对保留。
    async encodeRecord(projectId: string, sessionId: string): Promise<CheckpointPayloadRecord | null> {
        return this.encodeRecordVia(this.repos, projectId, sessionId);
    }

    /** 事务内形态：capture / fork 播种等事务回调调用方经回调取件口取仓储。 */
    // nm-style: keep-public — D.1 三方法形态的事务内腿：capture / fork 播种在回调里传 tx 取件口。
    async encodeRecordInTransaction(repos: TxRepositories, projectId: string, sessionId: string): Promise<CheckpointPayloadRecord | null> {
        const record = this.encodeRecordVia(repos, projectId, sessionId);
        return record;
    }

    /** 两形态共用体：取件那行在体内取（D.1 第 3 条 Via）。 */
    private async encodeRecordVia(repos: TxRepositories, projectId: string, sessionId: string): Promise<CheckpointPayloadRecord | null> {
        const heads = await this.listHeadsVia(repos, projectId, sessionId);
        if (heads.length === 0) {
            return null;
        }
        const root = SessionFiles.workplaceRoot(projectId, sessionId);
        return CheckpointPayload.encode(heads.map((head) => ({ path: head.path.slice(root.length + 1), version: head.headVersion })));
    }
}
