/**
 * TDBC-backed `chat_message` repository：只做 SQL 与行转换。
 *
 * @module domain/repo/message/message.repository
 */

import type { Row } from "@/api/driver/tdbc.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import type { LongTaskHooks } from "@/api/common/cancel/abort-scope.js";
import { AbortError } from "@/internal/infra/abort/create-abort-error.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { Interrupt, Outcome } from "@/api/common/errors/outcome.js";
import { ChatMessageData } from "@/api/model/message/message.js";
import type { MessageChanges, MessageDeleteQuery, MessageHiddenRangeUpdate, MessagePort, MessageQuery } from "../port/message.port.js";
import { BaseRepository } from "../../common/base.repository.js";
import { ChatMessageSql } from "@/internal/generated/sql/message/chat_message.mapper.generated.js";
import { Completed, Failed } from "@/api/common/errors/outcome.js";

/**
 * 消息 → 与 INSERT 列顺序对齐的参数对象。
 * 对象键顺序即列顺序：insert 走命名参数，insertBatch 的 Object.values 依赖此顺序。
 */
function toParams(message: ChatMessageData): Record<string, unknown> {
    return {
        id: message.id,
        sessionId: message.sessionId,
        seq: message.seq,
        role: message.role,
        contentJson: JSON.stringify(message.content),
        provider: message.provider,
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
    };
}

/** TDBC-backed `chat_message` repository. */
export class MessageRepository extends BaseRepository implements MessagePort {
    private readonly yieldFn: (() => Promise<void>) | undefined;

    /**
     * insertBatch 分片大小：每片至多 200 条，参数**按片构造**、SQL **按片下发**。
     *
     * 明文化后 toMessageParams 已无同步压缩，但 JSON.stringify 本身仍是同步重活，
     * 且参数数组里驻留的是明文 JSON（fork/copy 是全会话，2-3× 于压缩 blob，见
     * 消费处矩阵 #7）。按片构造 + 按片下发后，峰值内存从「全会话 ×1」降为
     * O(片大小)——构造与下发都不再堆成单个长任务。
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

    async queryByParams(params: MessageQuery): Promise<Result<Row[], AppError>> {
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
            return Result.ok(rows);
        }
        return Result.ok([]);
    }

    async queryById(id: string): Promise<Result<ChatMessageData | null, AppError>> {
        const rows = await this.tdbcTemplate.query(ChatMessageSql.queryById, { id });
        return rows.length === 0 ? Result.ok(null) : ChatMessageData.fromRow(rows[0]!);
    }

    async maxSeqBySession(sessionId: string): Promise<Result<number, AppError>> {
        const rows = await this.tdbcTemplate.query<{ max_seq: number | null }>(ChatMessageSql.maxSeqBySession, { sessionId });
        const maxSeq = rows[0]?.max_seq;
        return Result.ok(maxSeq == null ? 0 : Number(maxSeq));
    }

    async insert(message: ChatMessageData): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(ChatMessageSql.insert, toParams(message));
        return Result.ok(undefined);
    }

    async updateByParams(id: string, changes: MessageChanges): Promise<Result<boolean, AppError>> {
        if (Object.values(changes).some((value) => value !== undefined)) {
            let contentJson: string | undefined;
            if (changes.content !== undefined) {
                contentJson = JSON.stringify(changes.content);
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
                provider: changes.provider,
                modelName: changes.modelName,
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

    async updateHiddenBySeqRange(sessionId: string, update: MessageHiddenRangeUpdate): Promise<Result<number, AppError>> {
        const result = await this.tdbcTemplate.execute(ChatMessageSql.updateHiddenBySeqRange, {
            sessionId,
            fromSeq: update.fromSeq,
            toSeq: update.toSeq,
            hidden: update.hidden ? 1 : 0,
            prevHidden: update.prevHidden ? 1 : 0,
        });
        return Result.ok(result.changes);
    }

    async deleteByParams(params: MessageDeleteQuery): Promise<Result<number, AppError>> {
        if (params.id != null || params.sessionId != null || params.afterSeq != null) {
            const result = await this.tdbcTemplate.execute(ChatMessageSql.deleteByParams, {
                id: params.id,
                sessionId: params.sessionId,
                afterSeq: params.afterSeq,
            });
            return Result.ok(result.changes);
        }
        return Result.ok(0);
    }

    /** nm-style: keep-public — MessagePort 端口写口；fork-copy-seeder 经端口在事务内消费。 */
    async insertBatch(messages: readonly ChatMessageData[], hooks?: LongTaskHooks): Promise<Outcome<void>> {
        // 空数组直接返回，避免驱动对空 parametersList 的行为分歧，
        // 也让 fork/copy 在源会话无消息时不用特殊判断。
        if (messages.length === 0) {
            return new Completed(undefined);
        }
        // 入口判停：必然取消时不开启事务、不构造任何参数。
        const entryHit = hooks?.checkpoint?.();
        if (entryHit != null) return entryHit;
        // 参数按片构造、按片下发：峰值内存 O(片大小)。
        // 让步语义照旧：mobile 注入 createQuantumYield 时真正让出事件循环，
        // desktop/CLI/测试缺省注入时退化为一次 microtask 让步（与构造器注入的
        // 片间让步共用同一个 yieldFn，装配端只注入一处）。
        //
        // 中断语义（T-S13）：分片边界命中 checkpoint 时必须**在事务闭包内 throw**
        // 才能让 better-sqlite3 回滚整个小事务（平台协议例外）——直接 return 会让
        // 小事务 commit 已下发的分片，留下半批；外层 catch 再把这次 throw 转回
        // `Outcome.cancelled` / `replaced`。外层事务路径（copy/fork）的回滚由外层
        // 事务边界负责，本方法只交出中断结果。
        const chunkSize = MessageRepository.BATCH_PARAM_BUILD_CHUNK;
        let interrupt: Interrupt | null = null;
        try {
            for (let start = 0; start < messages.length; start += chunkSize) {
                const end = Math.min(start + chunkSize, messages.length);
                const parameters = messages.slice(start, end).map((message) => Object.values(toParams(message)));
                await this.tdbcTemplate.batch(ChatMessageSql.insertBatch, {}, parameters);
                // 分片边界（紧挨既有 yieldFn 之前）：先同步判停，命中即抛出触发回滚。
                const hit = hooks?.checkpoint?.();
                if (hit != null) {
                    interrupt = hit;
                    // nm-throw: keep — 与 better-sqlite3 的边界：其事务只在回调抛异常时整体回滚，不认 Result/Outcome 返回值；
                    // 中断以 throw 触发回滚不留半写批，interrupt 台账在出口转回 Outcome。
                    throw AbortError.create();
                }
                await this.yieldFn?.();
            }
            return new Completed(undefined);
        } catch (error) {
            // 取消不是错误：AbortError 只是事务回滚的载体，转回 Outcome 中断分支。
            if (interrupt != null) return interrupt;
            // 事务已结束，非中断异常收进 Outcome 失败分支：事务回调内的调用方按
            // `kind === "failed"` 转抛触发外层回滚（错误通道总纲：Outcome 方法不 reject）。
            return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error instanceof Error ? error.message : String(error) }, { cause: error }));
        }
    }
}
