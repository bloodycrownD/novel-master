/**
 * TDBC-backed `chat_message` repository：只做 SQL 与行转换。
 *
 * @module domain/repo/message/message.repository
 */

import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { NovelMasterChatMessage } from "@/api/model/message/message.js";
import type { MessageQuery } from "@/api/model/message/message-query.js";
import type { MessageChanges } from "@/api/model/message/message-changes.js";
import type { MessageCopyParams, MessageDeleteQuery, MessageHiddenRangeUpdate, MessagePort, MessageSnapshotCut, MessageTail } from "../port/message.port.js";
import { BaseRepository } from "../../common/base.repository.js";
import { ChatMessageSql } from "@/internal/generated/sql/message/chat_message.mapper.generated.js";

/**
 * 消息 → 与 INSERT 列顺序对齐的参数对象。
 * 对象键顺序即列顺序：insert 走命名参数，insertBatch 的 Object.values 依赖此顺序。
 */
function toParams(message: NovelMasterChatMessage): Record<string, unknown> {
    return {
        id: message.id,
        sessionId: message.sessionId,
        seq: message.seq,
        role: message.role,
        contentJson: JSON.stringify({ blocks: message.content }),
        createdAtMs: message.createdAtMs,
        hidden: message.hidden ? 1 : 0,
        attachmentsJson: message.attachments == null || message.attachments.length === 0 ? null : JSON.stringify(message.attachments),
        promptTokens: message.usage?.promptTokens ?? null,
        completionTokens: message.usage?.completionTokens ?? null,
        totalTokens: message.usage?.totalTokens ?? null,
        cacheReadTokens: message.usage?.cacheReadTokens ?? null,
        cacheCreationTokens: message.usage?.cacheCreationTokens ?? null,
        modelName: message.modelName ?? null,
        firstTokenMs: message.usage?.firstTokenMs ?? null,
        durationMs: message.usage?.durationMs ?? null,
        extraJson: message.extra == null ? null : JSON.stringify(message.extra),
        snapshotVersion: message.snapshotVersion ?? null,
    };
}

/** 复制搬运用会话内临时映射：旧 id → 新 id（seq 一并留存便于排查；同一连接跨事务可能残留，用时先清）。 */
const DROP_MESSAGE_COPY_MAP_SQL = "DROP TABLE IF EXISTS temp.tmp_message_copy_map";
const CREATE_MESSAGE_COPY_MAP_SQL = "CREATE TEMP TABLE temp.tmp_message_copy_map (old_id TEXT PRIMARY KEY, new_id TEXT NOT NULL, seq INTEGER NOT NULL)";

/** TDBC-backed `chat_message` repository. */
export class MessageRepository extends BaseRepository implements MessagePort {
    private readonly yieldFn: (() => Promise<void>) | undefined;

    /**
     * insertBatch 分片大小：每片至多 200 条，参数**按片构造**、SQL **按片下发**。
     *
     * 明文化后 toMessageParams 已无同步压缩，但 JSON.stringify 本身仍是同步重活，
     * 且参数数组里驻留的是明文 JSON（批量写调用可能一次传很长的消息数组）。按片构造
     * + 按片下发后，峰值内存从「整批 ×1」降为 O(片大小)——构造与下发都不再堆成单个长任务。
     *
     * chunk 按下标区间切分 messages（`slice` 只复制引用数组，不复制消息体）。
     */
    private static readonly BATCH_PARAM_BUILD_CHUNK = 200;

    /**
     * @param tdbcTemplate - 绑定连接的 SQL 模板。
     * @param yieldFn - insertBatch 片间让步函数（mobile 传 createQuantumYield(16)，desktop / cli 缺省不传）；
     *   core 只声明函数类型，由装配方注入具体实现，不反向依赖 RN 模块。
     */
    constructor(tdbcTemplate: TdbcTemplate, yieldFn?: () => Promise<void>) {
        super(tdbcTemplate);
        this.yieldFn = yieldFn;
    }

    async queryByParams(params: MessageQuery): Promise<Result<NovelMasterChatMessage[], AppError>> {
        if (params.ids == null || params.ids.length > 0) {
            const rows = await this.tdbcTemplate.query(ChatMessageSql.queryByParams, {
                sessionId: params.sessionId,
                ids: params.ids,
                role: params.role,
                hidden: params.hidden,
                fromSeq: params.fromSeq,
                toSeq: params.toSeq,
                beforeSeq: params.beforeSeq,
                limit: params.limit == null ? undefined : Math.max(1, Math.floor(params.limit)),
                offset: params.offset == null ? undefined : Math.max(0, Math.floor(params.offset)),
                descending: params.descending,
            });
            const messages: NovelMasterChatMessage[] = [];
            for (const row of rows) {
                const message = NovelMasterChatMessage.fromRow(row);
                if (!message.ok) {
                    return Result.err(message.error);
                }
                messages.push(message.value);
            }
            return Result.ok(messages);
        }
        return Result.ok([]);
    }

    async countByParams(params: MessageQuery): Promise<Result<number, AppError>> {
        if (params.ids == null || params.ids.length > 0) {
            const rows = await this.tdbcTemplate.query<{ count: number | bigint }>(ChatMessageSql.countByParams, {
                sessionId: params.sessionId,
                ids: params.ids,
                role: params.role,
                hidden: params.hidden,
                fromSeq: params.fromSeq,
                toSeq: params.toSeq,
                beforeSeq: params.beforeSeq,
            });
            return Result.ok(Number(rows[0]?.count ?? 0));
        }
        return Result.ok(0);
    }

    async queryById(id: string): Promise<Result<NovelMasterChatMessage | null, AppError>> {
        const rows = await this.tdbcTemplate.query(ChatMessageSql.queryById, { id });
        return rows.length === 0 ? Result.ok(null) : NovelMasterChatMessage.fromRow(rows[0]!);
    }

    async queryLastBySession(sessionId: string): Promise<Result<MessageTail | null, AppError>> {
        const rows = await this.tdbcTemplate.query<{ seq: number | null; snapshot_version: string | null }>(ChatMessageSql.queryLastBySession, { sessionId });
        const last = rows[0];
        return Result.ok(last == null ? null : { seq: Number(last.seq), snapshotVersion: last.snapshot_version });
    }

    async listSnapshotCuts(): Promise<Result<ReadonlyArray<MessageSnapshotCut>, AppError>> {
        const rows = await this.tdbcTemplate.query<{ session_id: string; project_id: string; cut: string }>(ChatMessageSql.listSnapshotCuts, {});
        return Result.ok(rows.map((row) => ({ sessionId: String(row.session_id), projectId: String(row.project_id), cut: String(row.cut) })));
    }

    async insert(message: NovelMasterChatMessage): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(ChatMessageSql.insert, toParams(message));
        return Result.ok(undefined);
    }

    async updateByParams(id: string, changes: MessageChanges): Promise<Result<boolean, AppError>> {
        if (Object.values(changes).some((value) => value !== undefined)) {
            let contentJson: string | undefined;
            if (changes.content !== undefined) {
                contentJson = JSON.stringify({ blocks: changes.content });
            }
            let hidden: number | undefined;
            if (changes.hidden !== undefined) {
                hidden = changes.hidden ? 1 : 0;
            }
            let attachmentsJson: string | null | undefined;
            if (changes.attachments !== undefined) {
                attachmentsJson = changes.attachments == null || changes.attachments.length === 0 ? null : JSON.stringify(changes.attachments);
            }
            let extraJson: string | null | undefined;
            if (changes.extra !== undefined) {
                extraJson = changes.extra == null ? null : JSON.stringify(changes.extra);
            }
            const result = await this.tdbcTemplate.execute(ChatMessageSql.updateByParams, {
                id,
                contentJson,
                hidden,
                attachmentsJson,
                extraJson,
                modelName: changes.modelName,
                snapshotVersion: changes.snapshotVersion,
                usageProvided: changes.usage !== undefined,
                promptTokens: changes.usage?.promptTokens ?? null,
                completionTokens: changes.usage?.completionTokens ?? null,
                totalTokens: changes.usage?.totalTokens ?? null,
                cacheReadTokens: changes.usage?.cacheReadTokens ?? null,
                cacheCreationTokens: changes.usage?.cacheCreationTokens ?? null,
                firstTokenMs: changes.usage?.firstTokenMs ?? null,
                durationMs: changes.usage?.durationMs ?? null,
            });
            return Result.ok(result.changes > 0);
        }
        return Result.ok(false);
    }

    async clearSnapshotVersionsBySession(sessionId: string): Promise<Result<number, AppError>> {
        const result = await this.tdbcTemplate.execute(ChatMessageSql.clearSnapshotVersionsBySession, { sessionId });
        return Result.ok(result.changes);
    }

    async updateHiddenBySeqRange(sessionId: string, update: MessageHiddenRangeUpdate): Promise<Result<number, AppError>> {
        const result = await this.tdbcTemplate.execute(ChatMessageSql.updateHiddenBySeqRange, {
            sessionId,
            fromSeq: update.fromSeq,
            toSeq: update.toSeq,
            hidden: update.hidden ? 1 : 0,
        });
        return Result.ok(result.changes);
    }

    async updateHiddenByAnchorSeq(sessionId: string, seq: number): Promise<Result<number, AppError>> {
        const result = await this.tdbcTemplate.execute(ChatMessageSql.updateHiddenByAnchorSeq, { sessionId, seq });
        return Result.ok(result.changes);
    }

    async deleteByParams(params: MessageDeleteQuery): Promise<Result<number, AppError>> {
        if (params.id != null || params.sessionId != null || params.fromSeq != null) {
            const result = await this.tdbcTemplate.execute(ChatMessageSql.deleteByParams, {
                id: params.id,
                sessionId: params.sessionId,
                fromSeq: params.fromSeq,
            });
            return Result.ok(result.changes);
        }
        return Result.ok(0);
    }

    async copyBySession(params: MessageCopyParams): Promise<Result<number, AppError>> {
        await this.tdbcTemplate.execute(DROP_MESSAGE_COPY_MAP_SQL, {});
        await this.tdbcTemplate.execute(CREATE_MESSAGE_COPY_MAP_SQL, {});
        await this.tdbcTemplate.execute(ChatMessageSql.insertCopyMap, { fromSessionId: params.fromSessionId, toSeq: params.toSeq });
        const copied = await this.tdbcTemplate.execute(ChatMessageSql.copyBySession, { fromSessionId: params.fromSessionId, toSessionId: params.toSessionId });
        // 快照截断点随消息行照抄（版本行也沿用原版本号），分叉后各自回滚互不影响；映射表用完即删。
        await this.tdbcTemplate.execute(DROP_MESSAGE_COPY_MAP_SQL, {});
        return Result.ok(Number(copied.changes));
    }

    /** nm-style: keep-public — MessagePort 端口批量写口（仓储契约公开语句，批量测试直接验证）。 */
    async insertBatch(messages: readonly NovelMasterChatMessage[]): Promise<Result<void, AppError>> {
        // 空数组直接返回，避免驱动对空 parametersList 的行为分歧，
        // 也让 fork 在源会话无消息时不用特殊判断。
        if (messages.length === 0) {
            return Result.ok(undefined);
        }
        // 参数按片构造、按片下发：峰值内存 O(片大小)。片间经 yieldFn 让步
        // （mobile 注入 createQuantumYield 时真正让出事件循环，其余装配方退化为一次 microtask）。
        const chunkSize = MessageRepository.BATCH_PARAM_BUILD_CHUNK;
        try {
            for (let start = 0; start < messages.length; start += chunkSize) {
                const end = Math.min(start + chunkSize, messages.length);
                const parameters = messages.slice(start, end).map((message) => Object.values(toParams(message)));
                await this.tdbcTemplate.batch(ChatMessageSql.insertBatch, {}, parameters);
                await this.yieldFn?.();
            }
            return Result.ok(undefined);
        } catch (error) {
            return Result.err(AppErrorOps.fromUnknown(error));
        }
    }
}
