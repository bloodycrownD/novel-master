/**
 * checkpoint / VFS 修复族共享的仓储依赖底座。
 *
 * 命名口径统一为 `xxxRepo` 后缀（truncate / revive / restore / backfill 同款）；
 * 各入口按需扩展出自己的 deps 类型，不合成单一胖对象。
 *
 * @module domain/manager/message-checkpoint/checkpoint-repo-deps
 */

import type { MessageCheckpointRepository } from "../../repo/message-checkpoint/port/message-checkpoint.port.js";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import type { VfsRevisionRepository } from "@/internal/domain/repo/vfs/port/vfs-revision.port.js";
import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { SqliteSessionKkvRepository } from "@/internal/domain/repo/session-kkv/impl/sqlite-session-kkv.repository.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { TruncateTailDeps } from "@/internal/domain/manager/message-checkpoint/truncate-tail-in-transaction.manager.js";

/** 共享底座：entry / revision / checkpoint 三个仓储。 */
export type CheckpointRepoDeps = {
    readonly entryRepo: VfsEntryRepository;
    readonly revisionRepo: VfsRevisionRepository;
    readonly checkpointRepo: MessageCheckpointRepository;
};

// nm-style: keep-public — 两处生产调用（MessageCheckpointFactory.createRepoDeps 转发 + DefaultMessageCheckpointService.release 事务外装配），非单点不可内联。
// nm-style: keep-bare — MessageCheckpointFactory 的 createRepoDeps / createTruncateTailDeps
// 本体下沉（manager 不能引 api/factory），bootstrap 工厂保留单行转发；签名与原工厂方法
// 逐字一致，消费方 message-checkpoint.manager / message.manager / message-transcript-effects，
// 名称入豁免账。
/** 构造 checkpoint / VFS 修复族共享的三个仓储依赖（conn 或事务 tx 均可）。 */
// nm-style: keep-bare — MessageCheckpointFactory.createRepoDeps 本体下沉，签名与原工厂方法逐字一致。
export function createCheckpointRepoDeps(conn: TdbcConnection): CheckpointRepoDeps {
    return {
        entryRepo: new SqliteVfsEntryRepository(conn),
        revisionRepo: new SqliteVfsRevisionRepository(conn),
        checkpointRepo: new SqliteMessageCheckpointRepository(conn),
    };
}

/**
 * 从事务连接构造 {@link TruncateTailDeps}。
 *
 * 截断只删消息与检查点锚点（变更点 24），依赖只带 message / checkpoint / kkv
 * 三项；checkpoint 复用 {@link createCheckpointRepoDeps} 的同源仓储。
 */
// nm-style: keep-public — 三处生产调用（MessageCheckpointFactory 转发 + message.manager 截断 + message-transcript-effects 转写裁剪）加三处测试直调，非单点不可内联。
// nm-style: keep-bare — MessageCheckpointFactory.createTruncateTailDeps 本体下沉，签名与原工厂方法逐字一致。
export function createTruncateTailDeps(tx: TdbcConnection): TruncateTailDeps {
    return {
        messageRepo: new SqliteMessageRepository(tx),
        checkpointRepo: new SqliteMessageCheckpointRepository(tx),
        sessionKkv: new SqliteSessionKkvRepository(tx),
    };
}
