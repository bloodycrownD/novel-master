/**
 * Session FS 服务工厂。
 *
 * @module service/session-fs/create-session-fs-service
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { SqliteVfsRevisionRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import { Path } from "@/api/common/path.js";
import { MessageCheckpointFactory } from "@/api/factory/message-checkpoint/message-checkpoint-factory.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import type { RollbackProbe } from "@/internal/domain/manager/message-checkpoint/rollback-flow.manager.js";
import { DefaultSessionFsService } from "@/api/service/session-fs/impl/session-fs.service.js";
import type { SessionFsService } from "@/api/service/session-fs/port/session-fs.port.js";

/**
 * {@link SessionFsServiceFactory.create} 可选装配项（均缺省 = 现状行为）。
 *
 * 本地定义而非复用 message-checkpoint 的 `MessageRollbackServiceOptions`：
 * session-fs 只透传回滚服务的两个装配项，不必把上一层的 options 类型暴露
 * 进自己的公开 API（避免跨层耦合）。
 */
interface SessionFsServiceOptions {
    /** 回滚链分段打点探针（mobile 在 __DEV__ 下注入；desktop/cli 不注入）。 */
    readonly probe?: RollbackProbe;
    /** plan 拉取列表行解析的片间让步（mobile 传 createQuantumYield(16)）。 */
    readonly yieldFn?: () => Promise<void>;
}

/** Session FS 服务工厂 + 会话 FS 数据清理集合。 */
export const SessionFsServiceFactory = {
    /** 为给定连接创建 {@link SessionFsService}（options 透传给回滚服务装配）。 */
    create(conn: TdbcConnection, options?: SessionFsServiceOptions): SessionFsService {
        return new DefaultSessionFsService({
            messageRollback: MessageCheckpointFactory.createRollback(conn, {
                probe: options?.probe,
                yieldFn: options?.yieldFn,
            }),
        });
    },

    /**
   * 删除会话 checkpoint 锚点行 + 按会话路径前缀删 revision 行（变更点 34 的清理体）。
   *
   * 统一路径重做后的口径：ref_count 手工账本与 sweep 挂点已退役，锚点行删除后
   * 被释放的版本随会话子树**整体删除**（范围含根自身、上界按后继公式；整体删除
   * 不走保留上限，blob 回收由 vfs_revision 触发器在删行时接管），entry 行由
   * 调用方的 {@link VfsTreeCopy.deletePrefix} 同前缀删除。
   */
    async deleteData(conn: TdbcConnection, projectId: string, sessionId: string): Promise<void> {
        await new SqliteMessageCheckpointRepository(conn).deleteCheckpointsForSession(sessionId);
        const root = VfsRoots.sessionRoot(projectId, sessionId);
        await new SqliteVfsRevisionRepository(conn).deleteUnderPrefix(root, Path.subtreeRangeEnd(root));
    },
} as const;
