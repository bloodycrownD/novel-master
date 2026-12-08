/**
 * session service 事务块共用的 chat 基础四仓储装配。
 *
 * 原 ChatServiceFactory.createRepoDeps 本体（bootstrap 工厂改单行转发）：
 * manager 不能引 api/factory，session.manager 事务块改引本落点。
 *
 * @module domain/manager/chat/session-repo-deps
 */

import { SqliteProjectRepository } from "@/internal/domain/repo/chat/impl/sqlite-project.repository.js";
import { SqliteSessionRepository } from "@/internal/domain/repo/chat/impl/sqlite-session.repository.js";
import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";

// nm-style: keep-public — 两处生产调用（ChatServiceFactory.createRepoDeps 转发 + DefaultSessionManager.create 事务块装配），非单点不可内联。
// nm-style: keep-bare — ChatServiceFactory.createRepoDeps 本体下沉（manager 不能引
// api/factory），session.manager 事务块唯一生产消费；签名与原工厂方法一致，名称入豁免账。
/**
 * 装配 chat 基础四仓储（projects / sessions / messages / vfs）；conn 或事务 tx 均可。
 *
 * project / session service 的事务块共用这组 domain 仓储构造；`revisions`
 * 只有 project.copy / project.delete 的 VFS 清理链消费，由 project service
 * 在基础四仓储之上自行追加，session 侧不构造无用实例。
 */
// nm-style: keep-bare — ChatServiceFactory.createRepoDeps 本体下沉（manager 不能引 api/factory），签名与原工厂方法一致。
export function createSessionRepoDeps(conn: TdbcConnection) {
    return {
        projects: new SqliteProjectRepository(conn),
        sessions: new SqliteSessionRepository(conn),
        messages: new SqliteMessageRepository(conn),
        vfs: new SqliteVfsEntryRepository(conn),
    };
}
