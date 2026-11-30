/**
 * fork / 异步复制共用：种带 content 的 revision、复制 workplace 规则（prepareTarget）；
 * 消息批量插入 + 同树 checkpoint 播种（seedMessages）。
 *
 * entry_id 化后 revision append / RevisionRefCount.adjust 吃 entryId；checkpoint files 直接存 entryId。
 *
 * **唯一入口**：workplace / checkpoints / revisions / entries 的 Sqlite 实例仅在此 helper 内自建；
 * message.service / session.service 的 reposFor 不得重复构造上述 repo。
 *
 * 异步复制的分界（spec mobile-refactor-chat-sessions §总体方案 A）：
 * - `prepareTarget` = 复制事务（会话级一次性）：revision 追加与 blob 校验只在这里做一次，
 *   重跑会重复计数。
 * - `seedMessages` = 消息批事务（可多批）：只做消息插入与 checkpoint 播种，
 *   **不得**重跑 revision 追加或 blob 校验；`listHeads` 按目标 scope 现读，
 *   各批拿到同一棵事务 1 已建好的树。
 *
 * @module domain/chat/logic/fork-copy-seeder
 */

import { SessionFiles } from "@/domain/message-checkpoint/logic/list-session-files.js";
import { SqliteMessageCheckpointRepository } from "@/domain/message-checkpoint/repositories/impl/sqlite-message-checkpoint.repository.js";
import { LogicalPath } from "@/domain/vfs/logic/vfs-path-mapper.js";
import { PathNormalizer } from "@/domain/vfs/repositories/impl/normalize-path.js";
import { SqliteVfsEntryRepository } from "@/domain/vfs/repositories/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsContentStore } from "@/domain/vfs/content-store/impl/sqlite-vfs-content-store.js";
import { SqliteVfsRevisionRepository } from "@/domain/vfs/repositories/impl/sqlite-vfs-revision.repository.js";
import { WorkplaceScope } from "@/domain/workplace/logic/workplace-scope.js";
import { SqliteWorkplaceRepository } from "@/domain/workplace/repositories/impl/sqlite-workplace.repository.js";
import { SqliteMessageRepository } from "@/domain/chat/repositories/impl/sqlite-message.repository.js";
import type { ChatMessageData } from "@/domain/chat/model/message.js";
import { AbortError } from "@/domain/abort/logic/create-abort-error.js";
import type { LongTaskHooks } from "@/domain/abort/model/abort-scope.js";
import { AppError } from "@/errors/app-error.js";
import { Result } from "@/errors/either.js";
import type { TdbcConnection } from "@/infra/tdbc/ports/connection.port.js";

type ForkCopySeedError = AppError;

/** {@link ForkCopySeeder.prepareTarget} 入参。 */
interface PrepareTargetInput {
    readonly projectId: string;
    readonly sourceSessionId: string;
    readonly targetSessionId: string;
}

/** {@link ForkCopySeeder.seedMessages} 入参。 */
interface SeedMessagesInput {
    readonly projectId: string;
    readonly targetSessionId: string;
    /** 已落到目标会话 id 的消息全文（含 hidden 状态）；seq 语义由调用方定（fork 重编、copy 保留原值）。 */
    readonly messages: ReadonlyArray<ChatMessageData>;
    /** 透传给 batchInsert：中断在事务边界转 throw 整体回滚（平台强制）。 */
    readonly hooks?: LongTaskHooks;
}

/**
 * 在已开事务内、目标会话的 VFS 树（copyTree）落好之后调用。
 *
 * 内部顺序钉死：list heads → findContentHash → revisions.append（只落 hash，不 put）→
 * session→session copyScope。
 *
 * @remarks 禁止嵌套调用 MessageCheckpointService.capture；禁止指望 backfill 播种。
 */
async function prepareTarget(tx: TdbcConnection, input: PrepareTargetInput): Promise<Result<void, ForkCopySeedError>> {
    const entries = new SqliteVfsEntryRepository(tx);
    const contentStore = new SqliteVfsContentStore(tx);
    const revisions = new SqliteVfsRevisionRepository(tx);
    const workplace = new SqliteWorkplaceRepository(tx);

    const { projectId, sourceSessionId, targetSessionId } = input;
    const targetScopeKey = LogicalPath.scopeKey({ kind: "session", projectId, sessionId: targetSessionId });

    const heads = await SessionFiles.listHeads(entries, projectId, targetSessionId);

    if (heads.length > 0) {
        // 批量取会话 scope 下所有文件 entry 的 meta（entryId → contentHash/mtime），
        // 消掉对每个 head 逐条 findByPath / findContentHash 的冗余全表探测。
        const scanned = await entries.scanFileEntriesWithMeta(targetScopeKey, "/");
        if (!scanned.ok) return Result.err(scanned.error);
        const metaByEntryId = new Map(scanned.value.map((m) => [m.entryId, m]));

        // 批量验 blob 存在性：同库 fork/copy 时 copyVfsTree 已确保 blob 落位，
        // 一次 IN 查询替代逐 head ensureBlob；缺失时保持与 ensureBlob 相同的报错语义。
        const hashes = [...new Set(heads.map((h) => metaByEntryId.get(h.entryId)?.contentHash).filter((h): h is string => h != null))];
        if (hashes.length > 0) {
            const existingBlobs = await contentStore.findExistingBlobHashes(hashes);
            const missing = hashes.find((h) => !existingBlobs.has(h));
            if (missing != null) {
                return Result.err(new AppError("VFS_CONTENT_BLOB_MISSING", { detail: `vfs_content_blob 缺失且无可回退明文: ${missing}` }));
            }
        }

        // 一次批量 INSERT 落全部 revision（ref_count 直接置 1，等价于逐条
        // append + RevisionRefCount.adjust(+1)，且省去 RevisionRefCount.adjust 的存在性回查）。
        const now = Date.now();
        const items = heads.map((head) => {
            const meta = metaByEntryId.get(head.entryId);
            if (meta == null) {
                // entry 缺失 / 非文件行，钉 deleted revision 兜底，防止脏 head 污染
                return {
                    entryId: head.entryId,
                    version: head.headVersion,
                    contentHash: null,
                    status: "deleted",
                    mtimeMs: now,
                    refCount: 1,
                };
            }
            return {
                entryId: head.entryId,
                version: head.headVersion,
                contentHash: meta.contentHash,
                status: "active",
                mtimeMs: meta.mtimeMs,
                refCount: 1,
            };
        });
        await revisions.batchAppendWithRefCount(items);
    }

    const sourceScope = WorkplaceScope.key({ kind: "session", projectId, sessionId: sourceSessionId });
    const targetScope = WorkplaceScope.key({ kind: "session", projectId, sessionId: targetSessionId });
    const copied = await workplace.copyScope(sourceScope, targetScope, (p) => PathNormalizer.normalize(p));
    if (!copied.ok) {
        return Result.err(copied.error);
    }
    return Result.ok(undefined);
}

/**
 * 在已开事务内、目标会话 VFS 与 revision 就绪之后调用：批量插入消息 + 按批播种
 * checkpoint（同一活树）。
 *
 * 中断沿 Outcome 通道上行的约束不变：batchInsert 的 cancelled/replaced 在这里转
 * `throw AbortError.create()` 驱动整体回滚（平台协议例外），由调用链端点的
 * repository 出口转回 Outcome；`Err` 分支由调用方 unwrapOrRollback 解包抛出。
 */
async function seedMessages(tx: TdbcConnection, input: SeedMessagesInput): Promise<Result<void, ForkCopySeedError>> {
    const entries = new SqliteVfsEntryRepository(tx);
    const checkpoints = new SqliteMessageCheckpointRepository(tx);
    const messages = new SqliteMessageRepository(tx);

    const { projectId, targetSessionId, messages: toInsert, hooks } = input;
    if (toInsert.length === 0) {
        return Result.ok(undefined);
    }

    // 事务边界（平台协议例外）：失败/中断都必须抛错驱动回滚——直接 return 会让
    // 外层事务 commit 半批消息。
    const inserted = await messages.batchInsert(toInsert, hooks);
    // nm-throw: keep — 事务内失败必须抛错驱动回滚，改 return Result 会让外层事务 commit 半批消息
    if (inserted.kind === "failed") throw inserted.error;
    // nm-throw: keep — 中断同理必须抛错回滚；Err/中断由调用链端点的 repository 出口转回 Outcome
    if (inserted.kind !== "completed") throw AbortError.create();

    const heads = await SessionFiles.listHeads(entries, projectId, targetSessionId);
    if (heads.length === 0) {
        return Result.ok(undefined);
    }
    const files = heads.map((h) => ({ entryId: h.entryId, revisionVersion: h.headVersion, path: h.logicalPath }));
    const createdAtMs = Date.now();
    // 批量播种：一次性写入所有消息的 checkpoint 锚点 + 文件指针 + ref_count，
    // 替代逐条 insertCheckpoint 循环。200 文件 × 500 消息从 ~1.8s 降到百毫秒级。
    await checkpoints.seedCheckpoints(targetSessionId, toInsert, files, createdAtMs);
    return Result.ok(undefined);
}

/** nm-style: keep-public — session.service（异步复制）与 message.service（fork）两个消费方的共用入口。 */
export const ForkCopySeeder = {
    prepareTarget,
    seedMessages,
} as const;
