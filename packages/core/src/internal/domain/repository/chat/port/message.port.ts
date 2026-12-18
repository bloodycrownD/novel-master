/**
 * Chat message repository port.
 *
 * @module domain/repo/chat/message.port
 */

import type { LongTaskHooks } from "@/api/common/cancel/abort-scope.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { ChatMessageData, ChatMessageHeader } from "@/api/model/chat/message.js";
import type { MessageContent } from "@/api/model/chat/content-block.js";

/**
 * Persistence for `chat_message` rows.
 *
 * 大结果集读（`mapRows` 分片解析的六个读口）与批量写 `batchInsert` 接受方法级
 * 可选 `hooks`，**不塞构造器**：注入方按调用点决定是否可中断，repository 实例
 * 本身保持无状态（同连接可能同时服务可中断与不可中断的调用方）。
 *
 * 中断语义：分片边界先 `hooks.checkpoint()` 同步判停，命中返回 `Outcome` 的
 * `cancelled` / `replaced` 分支、**不返回半份结果**；`failed` 只装业务失败。
 */
export interface MessagePort {
    /**
   * 按 seq 升序列出会话消息。`includeHidden: false` 在 SQL 层滤掉 hidden
   * 行（默认含 hidden——回滚锚定等既有口径依赖「含隐藏全量」）。
   */
    listBySession(sessionId: string, options?: { includeHidden?: boolean }, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>>;

    /**
   * 消息头投影（无正文，不取 content 列）：压缩 hide / 置位锚定等只需要
   * id/seq/role/hidden 的区间逻辑专用，大会话上替代全量读。
   */
    listMessageHeadersBySession(sessionId: string): Promise<Result<ChatMessageHeader[], AppError>>;

    /**
   * 统计会话消息行数（`SELECT COUNT(*) ... WHERE session_id = ?`）。
   *
   * 乐观锁只需要计数对比，不必把整行捞回内存——用这个替代 `listBySession().length`，
   * 1000 条消息从拉 1000 行退化成拉 1 行。
   */
    countBySession(sessionId: string): Promise<Result<number, AppError>>;

    // ============================================================
    // 窄读口区 · Wave C「全量读收窄系列」四条
    //
    // 这四条是同一个动作的四次落地：把「本来只需要一小块」的读取从 19 列
    // `listBySession` 上拆下来。**它们相邻排布是有意的护栏**（CR c1 K10）——
    // 下一个人想加第五个全列读口时，会先看见这四条并被提醒「该加窄口，不该加
    // 全列口」。每条都写明了「谁在用、为什么不能用别的」，因为「能不能用现成
    // 的某个口」正是最容易拍错的地方。
    //
    // 新增读口时照这四条的两条纪律来：① 能收窄就别全量；② 收窄的口只服务一个
    // 消费者，出现第二个消费者时**另起一条**，不要把上一条放宽。
    // ============================================================

    /**
   * 按 seq 升序跳过前 `offset` 行，取余下全部消息头（backfill 圈「新增段」用）。
   *
   * `offset` 是行偏移而非 seq 值（seq 可能因删除有洞）；SQLite 方言
   * `LIMIT -1 OFFSET ?` 表示不限条数。消息集只增不减时前 `offset` 行即
   * 上次扫描确认过的消息，返回的就是之后的新增段。
   *
   * @remarks **谁在用**：`decideBackfillShortCircuit`（增量段判定，只消费 `id`）。
   * @remarks **为什么不能用别的**：不能用 `listMessageHeadersBySession` + 内存
   *          `slice` —— 那会把 offset 之前的消息头也读回来，offset 越大浪费越多；
   *          更不能用 `listBySession` —— 19 列 + 逐行 `JSON.parse` 换一批
   *          根本不需要的 id。19 列 → 6 列、零 parse。
   * @remarks 新增第二个「要正文」的调用方时必须**另起读口**，不要放宽本口。
   */
    listBySessionOffset(sessionId: string, offset: number): Promise<Result<ChatMessageHeader[], AppError>>;

    /**
   * 按 seq 升序列出「seq <= maxSeq（含上界）」的消息（fork 上界收窄用）。
   *
   * fork 消费方的全部读都在锚点及更早方向（`filter(seq <= upTo.seq)`），
   * 锚点之后的整条尾巴是纯浪费——用户在第 3 条消息处 fork 一个 3000 条的
   * 会话时，2997 条正文被读回、逐行 `JSON.parse`、再整条丢掉。
   * 与 {@link listBySessionFromSeq} 对称（那边收下界、这边收上界）。
   *
   * @remarks **谁在用**：`message.service.ts` 的 `fork`。
   * @remarks **为什么不能用别的**：不能用 `listBySession` + 内存 `filter`
   *          ——过滤发生在读回**之后**，省不下任何一行；也不能用
   *          `listMessageHeadersBySession`，fork 要的是完整 `ChatMessageData`
   *          （含正文内容块）来重建目标会话。
   * @remarks **含 hidden**：本读口只加 `seq` 上界，**不得**加 `AND hidden = 0`
   *          ——fork 明确「Preserve hidden state」，滤掉 hidden 行会让 fork
   *          出来的会话**静默丢消息**。
   */
    listBySessionUpToSeq(sessionId: string, maxSeq: number, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>>;

    /**
   * tail + role 过滤：取「该 role 的最后 limit 条」（seq 升序返回）。
   *
   * @remarks **谁在用**：`message.service.ts` 的 `listBySessionTailOfRole` 转发
   *          方法（`subagent-tool.ts` 取「末条 assistant 的合并文本」时经
   *          service port 调用）。
   * @remarks **为什么不能用别的**：不能用 `listBySessionTail(sessionId, limit)`
   *          ——它的 `limit` 数的是**所有 role 的行**，夹在 assistant 回合之间的
   *          tool_result（role=user）会吃掉配额；也不能用
   *          `listBySessionTail(sessionId, 1)` 再过滤，assistant 之前最近的那条
   *          多半是 tool_result，直接落空。`role` 必须在 SQL 子查询里过滤、
   *          `limit` 只数该 role，子会话 41 条时也不再整条倒扫。
   */
    listBySessionTailOfRole(sessionId: string, role: string, limit: number, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>>;

    /**
   * 列出会话内全部消息 id（清空会话场景的删除链素材），不投影任何其他列。
   *
   * @remarks **谁在用**：`message.service.ts` 的 `truncateAfter`（空锚分支——
   *          `deleteBySession` 前把每条消息的 checkpoint 一并删掉）。
   * @remarks **为什么不能用别的**：不能用 `listBySession` ——19 列 + 逐行
   *          `JSON.parse` 换一批根本不需要任何正文的 id；`listMessageHeaders
   *          BySession` 也已含多余列。
   * @remarks ⚠ 不过滤 hidden：本读口产出的是「即将被 deleteBySession 全删」的
   *          消息集合，漏掉 hidden 行 = 漏删 checkpoint（孤儿行）。
   *
   * @remarks 本读口只取 id 单素材。
   */
    listIdsBySession(sessionId: string): Promise<Result<readonly string[], AppError>>;

    /**
   * 按 seq 升序列出「seq >= fromSeq（含下界）」的消息。
   *
   * 回滚 plan 拉取收窄口径（rollback-large-jank Step 2）：resolveRollbackPlan
   * 对消息列表的全部消费都落在「触发消息自身 + seq 更大方向」（锚点解析只做
   * tool_result 前向配对、tail 过滤只取锚点之后），锚点之前的消息不拉取。
   */
    listBySessionFromSeq(sessionId: string, fromSeq: number, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>>;

    listBySessionTail(sessionId: string, limit: number, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>>;

    listBySessionPage(sessionId: string, limit: number, beforeSeq?: number, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>>;

    findById(id: string): Promise<Result<ChatMessageData | null, AppError>>;

    nextSeq(sessionId: string): Promise<Result<number, AppError>>;

    insert(message: ChatMessageData): Promise<Result<void, AppError>>;

    /**
   * 批量写入消息：同一事务内按 200 条分片多次 `conn.batch`；空数组是 no-op
   * （不发出 SQL），方便调用方在不判断长度时直接传入。
   *
   * `hooks.checkpoint` 在分片边界（紧挨既有让路点之前）同步判停：命中时**在
   * 事务闭包内 throw `createAbortError()`** 让 better-sqlite3 整体回滚（平台
   * 协议例外），外层 catch 转回 `Outcome.cancelled` / `replaced`——目标表无本批
   * 残留；外层事务路径（copy/fork）的回滚由外层事务边界负责。
   */
    batchInsert(messages: readonly ChatMessageData[], hooks?: LongTaskHooks): Promise<Outcome<void>>;

    /**
   * 替换存储的消息正文。行缺失时返回 false。
   *
   * 入参为 MessageContent 对象——JSON 序列化收口在 repository（service 层
   * 不再 stringify）。
   */
    updateContent(id: string, content: MessageContent): Promise<Result<boolean, AppError>>;

    delete(id: string): Promise<Result<boolean, AppError>>;

    deleteBySession(sessionId: string): Promise<Result<void, AppError>>;

    /** Deletes messages with seq strictly greater than `afterSeq` in the session. */
    deleteAfterSeq(sessionId: string, afterSeq: number): Promise<Result<void, AppError>>;

    /** 列出 seq > afterSeq 的消息 id（截断 tail 用，避免全量 listBySession）。 */
    listIdsAfterSeq(sessionId: string, afterSeq: number): Promise<Result<string[], AppError>>;

    /** Update the hidden state of messages in a seq range. Returns count of affected rows. */
    updateHiddenRange(sessionId: string, fromSeq: number, toSeq: number, hidden: boolean): Promise<Result<number, AppError>>;
}
