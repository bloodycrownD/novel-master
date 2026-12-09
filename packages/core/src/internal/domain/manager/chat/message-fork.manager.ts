/**
 * 会话分叉（fork）状态机（message.service.fork 收口）。
 *
 * 顺序钉死：VFS → prepareTarget(REV + RULE) → seedMessages(MSG ids + CK)。
 * 统一路径模型：workplace 子树前缀复制 …/sessions/{src}/workplace → …/{fork}/workplace
 * （会话 meta/ 不复制、不进 record）。
 *
 * @module domain/manager/chat/message-fork
 */

import { Random } from "@/api/common/random.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { ChatSession } from "@/api/model/chat/session.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import { AppError } from "@/api/common/errors/app-error.js";
import type { LongTaskHooks } from "@/api/model/abort/abort-scope.js";
import { AbortError } from "@/internal/infra/abort/create-abort-error.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { TdbcTransaction } from "@/internal/infra/tdbc/logic/transaction-helper.js";
import type { MessageRepository } from "@/internal/domain/repo/chat/port/message.port.js";
import type { SessionRepository } from "@/internal/domain/repo/chat/port/session.port.js";
import { SqliteSessionRepository } from "@/internal/domain/repo/chat/impl/sqlite-session.repository.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsContentStore } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-content-store.repository.js";
import { ForkCopySeeder } from "@/internal/domain/manager/chat/fork-copy-seeder.manager.js";
import { SessionFiles } from "@/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import { VfsTreeCopy } from "@/internal/domain/manager/vfs/vfs-tree-copy.manager.js";

/** {@link createMessageForkOps} 依赖：根连接 + 根连接会话/消息仓储（校验与上界读在事务外）。 */
interface MessageForkDeps {
    readonly conn: TdbcConnection;
    readonly sessions: SessionRepository;
    readonly messages: MessageRepository;
}

/** {@link createMessageForkOps} 固定依赖后的 fork 操作面。 */
export interface MessageForkOps {
    /**
     * Creates a new session with source session VFS and messages up to `upToMessageId`.
     *
     * `hooks` 透传给上界读口与 `batchInsert`：中断在事务边界转
     * `throw createAbortError()` 整体回滚（不留半写 fork）。
     */
    fork(params: { readonly sessionId: string; readonly upToMessageId: string; readonly hooks?: LongTaskHooks }): Promise<Outcome<ChatSession>>;
}

// nm-style: keep-public — DefaultMessageManager 构造体绑定的 ops 工厂（元组收闭包、持有者构造一次），实现体不能内联进构造体。
// nm-style: keep-bare — B4 ops 工厂本体（落点先例同 checkpoint-repo-deps / session-repo-deps），唯一生产消费方。
export function createMessageForkOps(deps: MessageForkDeps): MessageForkOps {
    const { conn, sessions, messages } = deps;
    return {
        async fork(params) {
            const { sessionId, upToMessageId, hooks } = params;
            const source = await sessions.findById(sessionId);
            if (source == null) {
                return { kind: "failed", error: new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }) };
            }
            // 复制中 / 复制失败的会话不能作为 fork 来源（含半批数据）。
            if (source.copyStatus != null) {
                return { kind: "failed", error: new AppError("SESSION_COPYING", { detail: `session is being copied: ${sessionId}` }) };
            }
            const upTo = await messages.findById(upToMessageId);
            if (upTo == null || upTo.sessionId !== sessionId) {
                return { kind: "failed", error: new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${upToMessageId}`, kind: "message", id: upToMessageId, sessionId, messageId: upToMessageId }) };
            }
            // 上界收窄读口：fork 的全部消费都落在「锚点及更早」方向，锚点之后的
            // 整条尾巴是纯浪费。旧形态是 listBySession 全量读 + 事务内 filter 丢弃。
            const allRead = await messages.listBySessionUpToSeq(sessionId, upTo.seq, hooks);
            if (allRead.kind === "failed") return { kind: "failed", error: allRead.error };
            // 中断沿返回值上行（Outcome 通道）：cancelled/replaced 原样透传，事务回调内的
            // 中断仍走 throw 回滚（平台强制），由 repository 出口转回 Outcome。
            if (allRead.kind !== "completed") return allRead;
            const all = allRead.value;
            if (all.length === 0) {
                // 空集合守卫**必须在开事务之前**：上界读口在事务外，锚点之前的消息一条都
                // 没有时直接拒绝，不为一个必然回滚的动作开事务。
                return { kind: "failed", error: new AppError("CHAT_INVALID_ARGUMENT", { detail: "No messages to fork up to the given id" }) };
            }
            // 标题编号走不过滤语句（含已删、含子会话）：已标记未 purge 的行在下面内存里
            // 跳过，编号不受它们影响；含子会话则让子会话的 ckpt 标题也参与去重。
            const projectSessions = await sessions.listAllByProject(source.projectId);
            const forkBaseTitle = source.title?.trim() || "会话";
            const forkTitlePattern = new RegExp(`^${forkBaseTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}_ckpt_(\\d+)$`);
            let maxForkIndex = 0;
            for (const session of projectSessions) {
                if (session.deletedAtMs != null || session.title == null || session.title === "") {
                    continue;
                }
                const match = session.title.match(forkTitlePattern);
                if (match) {
                    maxForkIndex = Math.max(maxForkIndex, Number.parseInt(match[1]!, 10));
                }
            }
            const forkTitle = `${forkBaseTitle}_ckpt_${maxForkIndex + 1}`;
            const forkTransaction = conn.transaction(async (tx) => {
                const txSessions = new SqliteSessionRepository(tx);
                const txVfs = new SqliteVfsEntryRepository(tx);
                // 上界读口的返回集合与旧的 all.filter(m => m.seq <= upTo.seq) 逐条等价，
                // 零新增过滤语义（含 hidden 行——fork 要 Preserve hidden state）。
                const toCopy: ChatMessageData[] = all;
                const now = Date.now();
                const forked: ChatSession = {
                    id: Random.uuid(),
                    projectId: source.projectId,
                    title: forkTitle,
                    // fork 出的是独立主会话，不继承源会话的 parent 关系。
                    parentSessionId: null,
                    createdAtMs: now,
                    updatedAtMs: now,
                    deletedAtMs: null,
                    copyStatus: null,
                    copySourceSessionId: null,
                    copySourceSeq: null,
                };
                await txSessions.insert(forked);
                // 刻意不复制 session_kkv（SPEC：fork/copy 不复制 kkv）
                // 刻意不复制 composer_draft_json（维持现状）
                // agent_config_json：继承源会话配置（与 copy 一致）。必须走 repo 层——
                // NULL 静默跳过；service 层 getSessionAgentConfig 对 NULL 会抛且不在本事务上。
                const sourceAgentConfigJson = await txSessions.getSessionAgentConfig(source.id);
                if (sourceAgentConfigJson != null) {
                    await txSessions.setSessionAgentConfig(forked.id, sourceAgentConfigJson, now);
                }
                // 事务边界（平台协议例外）：VFS 复制与批量写入的中断/失败都必须抛错，
                // 才能让驱动整体回滚——直接 return Outcome 会 commit 半写 fork。
                const copyOptions = { contentStore: new SqliteVfsContentStore(tx), hooks };
                const vfsCopied = await VfsTreeCopy.copyTree({ repo: txVfs, from: { pathPrefix: SessionFiles.workplaceRoot(source.projectId, source.id) }, to: { pathPrefix: SessionFiles.workplaceRoot(source.projectId, forked.id) }, ...copyOptions });
                if (vfsCopied.kind === "failed") throw vfsCopied.error;
                if (vfsCopied.kind !== "completed") throw AbortError.create();

                // seed 失败靠抛错回滚（总纲 §五例外 2）：事务回调内 return r 不回滚会留下半写 fork，
                // 解包字收口在 unwrapOrRollback（门⑦），异常穿出 transaction 由调用链端点 catch 收口。
                await TdbcTransaction.unwrapOrRollback(await ForkCopySeeder.prepareTarget(tx, { projectId: source.projectId, sourceSessionId: source.id, targetSessionId: forked.id }));

                let seq = 1;
                // 逐条 INSERT 改成先构造数组再一次 batchInsert，把 M 次 round-trip 收敛成 1 次。
                // Preserve hidden state when forking。
                const forkedMessages: ChatMessageData[] = toCopy.map((msg) => ({ ...msg, id: Random.uuid(), sessionId: forked.id, seq: seq++ }));
                await TdbcTransaction.unwrapOrRollback(await ForkCopySeeder.seedMessages(tx, { projectId: source.projectId, targetSessionId: forked.id, messages: forkedMessages, hooks }));
                return forked;
            });
            return { kind: "completed", value: await forkTransaction };
        },
    };
}
