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

import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { SessionFiles } from "@/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repository/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsContentStore } from "@/internal/domain/repository/vfs/impl/sqlite-vfs-content-store.repository.js";
import { SqliteWorkplaceRepository } from "@/internal/domain/repository/workplace/impl/sqlite-workplace.repository.js";
import { SqliteMessageRepository } from "@/internal/domain/repository/chat/impl/sqlite-message.repository.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { LongTaskHooks } from "@/api/common/cancel/abort-scope.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import {Outcome, Completed, Failed} from "@/api/common/errors/outcome.js";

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
    /** 透传给 batchInsert：中断写 cancelled/replaced 分支，由本成员原样交还、execute 整体回滚。 */
    readonly hooks?: LongTaskHooks;
}

/** fork / 异步复制共用的播种入口（原 ForkCopySeeder 静态对象补成类，登记内部行 forkCopySeeder）。 */
export class ForkCopySeeder extends BaseManager {
    protected readonly row = "forkCopySeeder";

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
    async prepareTarget(input: PrepareTargetInput): Promise<Result<void, ForkCopySeedError>> {
        return this.transactional(async (self) => {
            const repositories = self.container.get("repositoryManager");
            const entries = repositories.get(SqliteVfsEntryRepository);
            const contentStore = repositories.get(SqliteVfsContentStore);
            const workplace = repositories.get(SqliteWorkplaceRepository);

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
            const ensured = await self.container.get("vfsManager").ensureDir(targetRoot);
            if (!ensured.ok) {
                return Result.err(ensured.error);
            }

            // 批量验 blob 存在性：同库 fork/copy 时 copyVfsTree 已确保 blob 落位，
            // 一次 IN 查询替代逐 head ensureBlob；缺失时保持与 ensureBlob 相同的报错语义。
            const scanned = await entries.scanFileEntriesWithMeta(targetRoot);
            if (!scanned.ok) {
                return Result.err(scanned.error);
            }
            const hashes = [...new Set(scanned.value.map((m) => m.contentHash).filter((h): h is string => h != null))];
            if (hashes.length > 0) {
                const existingBlobs = await contentStore.findExistingBlobHashes(hashes);
                if (!existingBlobs.ok) {
                    return Result.err(existingBlobs.error);
                }
                const missing = hashes.find((h) => !existingBlobs.value.has(h));
                if (missing != null) {
                    return Result.err(new AppError("VFS_CONTENT_BLOB_MISSING", { detail: `vfs_content_blob 缺失且无可回退明文: ${missing}` }));
                }
            }

            // 树拷贝不再记版本（版本只在用户保存与检查点捕获时产生），这里只负责规则前缀复制。

            // 同树前缀复制：源/目标会话 workplace 根之间按前缀改写复制规则行。
            const copied = await workplace.copyRules(SessionFiles.workplaceRoot(projectId, sourceSessionId), targetRoot);
            if (!copied.ok) {
                return Result.err(copied.error);
            }
            return Result.ok(undefined);
        });
    }

    /**
     * 在已开事务内、目标会话 VFS 与 revision 就绪之后调用：批量插入消息 + 按批播种
     * checkpoint（同一活树）。
     *
     * 失败与中断沿 Outcome 通道原样上行（对象装配「事务入口」定稿）：batchInsert 的
     * failed/cancelled/replaced 分支由本成员原样交还，调用方在 execute 回调内把非
     * completed 分支写进 Outcome，execute 整体回滚并把分支原样交还（不再借抛错驱动
     * 回滚——直接 return 只会落到调用方手里，不会让外层事务提交半批消息）。
     */
    async seedMessages(input: SeedMessagesInput): Promise<Outcome<void>> {
        return this.transactionalOutcome(async (self) => {
            const repositories = self.container.get("repositoryManager");
            const checkpoints = repositories.get(SqliteMessageCheckpointRepository);
            const messages = repositories.get(SqliteMessageRepository);

            const { projectId, targetSessionId, messages: toInsert, hooks } = input;
            if (toInsert.length === 0) {
                return new Completed(undefined);
            }

            // 失败与中断分支原样交还：execute 对非 completed 分支整体回滚，中断不再折损成
            // 基础设施失败（cancelled/replaced 原样到达调用方）。
            const inserted = await messages.batchInsert(toInsert, hooks);
            if (inserted.kind !== "completed") {
                return inserted;
            }

            const record = await self.container.get("sessionFiles").encodeRecord(projectId, targetSessionId);
            if (!record.ok) {
                return new Failed(record.error);
            }
            if (record.value == null) {
                return new Completed(undefined);
            }
            const createdAtMs = Date.now();
            // 批量播种：全部锚点指向同一条 record（所有消息共享同一棵树；版本号是
            // prepareTarget 全局发号播种的目标会话新号），替代逐条 insertCheckpoint 循环。
            const seeded = await checkpoints.seedCheckpoints(targetSessionId, toInsert, record.value, createdAtMs);
            if (!seeded.ok) {
                return new Failed(seeded.error);
            }
            return new Completed(undefined);
        });
    }
}
