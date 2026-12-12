/**
 * fork / 异步复制共用：全局发号播种目标会话版本行、复制 workplace 规则
 * （prepareTarget）；消息批量插入 + 同树 checkpoint 播种（seedMessages）。
 *
 * 统一路径 + 全局发号形态：fork/copy 的版本行唯一执行主体是 prepareTarget
 * ——目标会话每个文件走统一全局发号入口新建 revision 行，
 * content_hash 复用源 blob；checkpoint files 的引用号由 seedMessages 现读。
 * 范围钉死在目标会话 workplace 子树：会话 meta/ 不复制、
 * 不播种 revision 行、不进 record。
 *
 * **唯一入口**：workplace / checkpoints / revisions / entries 的 Sqlite 仓储仅经本类
 * 以事务取件口取件；message.service / session.service 的 reposFor 不得重复构造上述 repo。
 *
 * 异步复制的分界（spec mobile-refactor-chat-sessions §总体方案 A）：
 * - `prepareTarget` = 复制事务（会话级一次性）：revision 追加与 blob 校验只在这里做一次，
 *   重跑会重复计数。
 * - `seedMessages` = 消息批事务（可多批）：只做消息插入与 checkpoint 播种，
 *   **不得**重跑 revision 追加或 blob 校验；`listHeads` 按目标子树现读，
 *   各批拿到同一棵事务 1 已建好的树。
 *
 * @module domain/manager/chat/fork-copy-seeder
 */

import { SessionFiles } from "@/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsContentStore } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-content-store.repository.js";
import { SqliteVfsRevisionRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import { LiveHeadRevisionSeeder } from "@/internal/domain/manager/vfs/seed-live-head-revisions.manager.js";
import { ParentDirs } from "@/internal/domain/manager/vfs/ensure-parent-dirs.manager.js";
import { SqliteWorkplaceRepository } from "@/internal/domain/repo/workplace/impl/sqlite-workplace.repository.js";
import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import { AbortError } from "@/internal/infra/abort/create-abort-error.js";
import type { LongTaskHooks } from "@/api/model/abort/abort-scope.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";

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

/** fork / 异步复制共用的播种入口（原 ForkCopySeeder 静态对象补成类，登记内部行 forkCopySeeder）。 */
export class ForkCopySeeder {
    /**
     * 在已开事务内、目标会话的 VFS 树（copyTree）落好之后调用。
     *
     * 全局发号播种契约：目标会话每个文件的版本行按统一全局发号入口
     * 新建（content_hash 复制树已复用的源 blob，blob 触发器自动计数），entry head
     * 重指向全局号；record 引用这批新号由 {@link ForkCopySeeder.seedMessages} 播种时现读。内部顺序
     * 钉死：验 blob 存在性 → seedUnderPrefix（全局发号播种）→ 会话 workplace 规则前缀复制（copyRules）。
     *
     * @remarks 禁止嵌套调用 MessageCheckpointService.capture；禁止指望 backfill 播种。
     */
    @Transactional
    async prepareTarget(tx: TxRepositories, input: PrepareTargetInput): Promise<Result<void, ForkCopySeedError>> {
        const entries = tx.get(SqliteVfsEntryRepository);
        const contentStore = tx.get(SqliteVfsContentStore);
        const revisions = tx.get(SqliteVfsRevisionRepository);
        const workplace = tx.get(SqliteWorkplaceRepository);

        const { projectId, sourceSessionId, targetSessionId } = input;
        // 复制与播种仅 workplace 子树——会话 meta/ 不复制、不播种
        // revision 行、不进 record（fork 后回滚按 payload 恢复不得拨动会话 meta，
        // 验收 prd.md:223）。copyTree 的 from/to 前缀（message/session 两调用点）
        // 与本前缀同口径收窄。
        const targetRoot = SessionFiles.workplaceRoot(projectId, targetSessionId);

        // 目标父链目录行：copyTree 的目录段跳过源根自身（relative 为空），目标
        // workplace 根与会话根行不由复制建出——spec §3.1
        // 要求各级真实目录行，无行且无子项的 list 报 VFS_NOT_FOUND（fork 后逐级导航
        // 断链）。fork/copy 两链在此统一补行（幂等）；置于验 blob / seedUnderPrefix /
        // copyRules 之前，目录行是目标树的落址基础。
        const ensured = await ParentDirs.ensureDir(entries, targetRoot);
        if (!ensured.ok) return Result.err(ensured.error);

        // 批量验 blob 存在性：同库 fork/copy 时 copyVfsTree 已确保 blob 落位，
        // 一次 IN 查询替代逐 head ensureBlob；缺失时保持与 ensureBlob 相同的报错语义。
        const scanned = await entries.scanFileEntriesWithMeta(targetRoot);
        if (!scanned.ok) return Result.err(scanned.error);
        const hashes = [...new Set(scanned.value.map((m) => m.contentHash).filter((h): h is string => h != null))];
        if (hashes.length > 0) {
            const existingBlobs = await contentStore.findExistingBlobHashes(hashes);
            const missing = hashes.find((h) => !existingBlobs.has(h));
            if (missing != null) {
                return Result.err(new AppError("VFS_CONTENT_BLOB_MISSING", { detail: `vfs_content_blob 缺失且无可回退明文: ${missing}` }));
            }
        }

        // 全局发号播种：为每个目标文件新建 revision 行（path = 目标会话新路径、
        // content_hash 复用源 blob）并把 entry head 重指向全局号。
        const seeded = await LiveHeadRevisionSeeder.seedUnderPrefix({ entryRepo: entries, revisionRepo: revisions, pathPrefix: targetRoot, source: "system" });
        if (!seeded.ok) {
            return Result.err(seeded.error);
        }

        // 同树前缀复制：源/目标会话 workplace 根之间按前缀改写复制规则行。
        const copied = await workplace.copyRules(SessionFiles.workplaceRoot(projectId, sourceSessionId), targetRoot);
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
     * `throw AbortError.create()`（本成员的抛错回滚契约不变，异常由所在 execute
     * 入口沿 cause 链收成 failed）；`Err` 分支由调用方在事务回调内写成
     * `{ kind: "failed", error }`，execute 对非 completed 分支整体回滚并原样交还。
     */
    @Transactional
    async seedMessages(tx: TxRepositories, input: SeedMessagesInput): Promise<Result<void, ForkCopySeedError>> {
        const entries = tx.get(SqliteVfsEntryRepository);
        const checkpoints = tx.get(SqliteMessageCheckpointRepository);
        const messages = tx.get(SqliteMessageRepository);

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

        const record = await SessionFiles.encodeRecord(entries, projectId, targetSessionId);
        if (record == null) {
            return Result.ok(undefined);
        }
        const createdAtMs = Date.now();
        // 批量播种：全部锚点指向同一条 record（所有消息共享同一棵树；版本号是
        // prepareTarget 全局发号播种的目标会话新号），替代逐条 insertCheckpoint 循环。
        await checkpoints.seedCheckpoints(targetSessionId, toInsert, record, createdAtMs);
        return Result.ok(undefined);
    }
}
