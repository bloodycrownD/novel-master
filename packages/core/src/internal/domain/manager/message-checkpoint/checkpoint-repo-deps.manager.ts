/**
 * checkpoint / VFS 修复族共享的仓储依赖底座（类型）。
 *
 * 命名口径统一为 `xxxRepo` 后缀（truncate / revive / restore / backfill 同款）；
 * 各入口按需扩展出自己的 deps 类型，不合成单一胖对象。按连接 / 事务连接现造
 * 仓储的装配（原 createCheckpointRepoDeps / createTruncateTailDeps 两个工厂）随
 * 对象装配改造退役：调用点就地用回调给的连接 new 仓储（事务回调内禁止换成取值
 * 属性——外层根连接在事务持锁期间不可用，那是死锁不是报错）。
 *
 * @module domain/manager/message-checkpoint/checkpoint-repo-deps
 */

import type { MessageCheckpointRepository } from "../../repo/message-checkpoint/port/message-checkpoint.port.js";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import type { VfsRevisionRepository } from "@/internal/domain/repo/vfs/port/vfs-revision.port.js";

/** 共享底座：entry / revision / checkpoint 三个仓储。 */
export type CheckpointRepoDeps = {
    readonly entryRepo: VfsEntryRepository;
    readonly revisionRepo: VfsRevisionRepository;
    readonly checkpointRepo: MessageCheckpointRepository;
};
