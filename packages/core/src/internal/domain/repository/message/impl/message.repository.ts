/**
 * TDBC-backed `chat_message` repository.
 *
 * @module domain/repo/chat/message.repository
 */

import type { Row } from "@/api/driver/tdbc.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { Coerce } from "@/api/common/util/coerce.js";
import { Json } from "@/api/common/util/json.js";
import type { LongTaskHooks } from "@/api/common/cancel/abort-scope.js";
import { AbortError } from "@/internal/infra/abort/create-abort-error.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { Interrupt, Outcome } from "@/api/common/errors/outcome.js";
import { MessageContentParser } from "../../../component/message/message-content.parser.js";
import { MessageAttachmentSchema } from "@/api/model/message/message-attachment.schema.js";
import type { ChatMessageData } from "@/api/model/message/message.js";
import { ChatMessageClassifier } from "../../../component/message/chat-message.classifier.js";
import type { MessageUsage } from "../../../model/message/message-usage.js";
import type { MessageChanges, MessageDeleteQuery, MessageHiddenRangeUpdate, MessagePort, MessageQuery } from "../port/message.port.js";
import { BaseRepository } from "../../common/base.repository.js";
import { ChatMessageSql } from "@/internal/generated/sql/message/chat_message.mapper.generated.js";
import { Completed, Failed } from "@/api/common/errors/outcome.js";

/**
 * 把 ChatMessageData 摊平成与 insertColumns 列顺序对齐的参数对象。
 *
 * 对象键顺序即列顺序：insert 走命名参数，insertBatch 的 Object.values 依赖此顺序。
 * 消息正文只写明文一种形态：content_json 直存 blocks JSON，content_encoding /
 * content_blob 两列保留在 INSERT 列清单里但恒绑 NULL（读路径只认 content_json）。
 */
function toMessageParams(message: ChatMessageData): Record<string, unknown> {
    const attachmentsJson = message.attachments == null || message.attachments.length === 0 ? null : JSON.stringify(message.attachments);
    return {
        id: message.id,
        sessionId: message.sessionId,
        seq: message.seq,
        role: message.role,
        contentJson: JSON.stringify(message.content),
        contentEncoding: null,
        contentBlob: null,
        provider: message.provider,
        providerId: message.providerId ?? null,
        rawJson: message.raw == null ? null : JSON.stringify(message.raw),
        createdAtMs: message.createdAtMs,
        // Convert boolean to integer: true = 1, false = 0
        hidden: message.hidden ? 1 : 0,
        attachmentsJson,
        promptTokens: message.usage?.promptTokens ?? null,
        completionTokens: message.usage?.completionTokens ?? null,
        totalTokens: message.usage?.totalTokens ?? null,
        cacheReadTokens: message.usage?.cacheReadTokens ?? null,
        cacheCreationTokens: message.usage?.cacheCreationTokens ?? null,
        modelName: message.modelName ?? null,
        firstTokenMs: message.usage?.firstTokenMs ?? null,
        durationMs: message.usage?.durationMs ?? null,
    };
}

/** 存储行损坏：把底层解析失败收成可区分的 `CHAT_MESSAGE_CORRUPT`。 */
function corruptMessageRow(row: Row, field: string, cause: unknown): AppError<"CHAT_MESSAGE_CORRUPT"> {
    const detail = cause instanceof Error ? cause.message : String(cause);
    return new AppError("CHAT_MESSAGE_CORRUPT", { detail: `chat_message ${String(row.id)} ${field} 损坏：${detail}`, messageId: String(row.id), field });
}

function rowToMessage(row: Row): Result<ChatMessageClassifier, AppError> {
    // 正文只有明文一种形态：content_json 直接 parse；解析失败归 CHAT_MESSAGE_CORRUPT。
    const content = MessageContentParser.parse(String(row.content_json));
    if (content.ok) {
        const attachments = MessageAttachmentSchema.parseJson(Coerce.nullableText(row.attachments_json));
        // usage 列全空时保持「无 usage 属性」形状（条件 spread 保证空对象没有 key）。
        const usageFields: MessageUsage = {
            ...(row.prompt_tokens != null ? { promptTokens: Number(row.prompt_tokens) } : {}),
            ...(row.completion_tokens != null ? { completionTokens: Number(row.completion_tokens) } : {}),
            ...(row.total_tokens != null ? { totalTokens: Number(row.total_tokens) } : {}),
            ...(row.cache_read_tokens != null ? { cacheReadTokens: Number(row.cache_read_tokens) } : {}),
            ...(row.cache_creation_tokens != null ? { cacheCreationTokens: Number(row.cache_creation_tokens) } : {}),
            ...(row.first_token_ms != null ? { firstTokenMs: Number(row.first_token_ms) } : {}),
            ...(row.duration_ms != null ? { durationMs: Number(row.duration_ms) } : {}),
        };
        const usage: MessageUsage | undefined = Object.keys(usageFields).length > 0 ? usageFields : undefined;
        let raw: Record<string, unknown> | null = null;
        if (row.raw_json != null) {
            const parsed = Json.parseText(String(row.raw_json));
            if (!parsed.ok) {
                return Result.err(corruptMessageRow(row, "raw_json", parsed.error));
            }
            raw = parsed.value as Record<string, unknown>;
        }
        return Result.ok(ChatMessageClassifier.from({
            id: String(row.id),
            sessionId: String(row.session_id),
            seq: Number(row.seq),
            role: String(row.role),
            content: content.value,
            provider: Coerce.nullableText(row.provider),
            providerId: Coerce.nullableText(row.provider_id),
            modelName: Coerce.nullableText(row.model_name),
            raw,
            createdAtMs: Number(row.created_at_ms),
            hidden: Number(row.hidden) === 1,
            ...(attachments != null ? { attachments } : {}),
            ...(usage != null ? { usage } : {}),
        }));
    }
    return Result.err(corruptMessageRow(row, "content_json", content.error));
}

/** TDBC-backed `chat_message` repository. */
export class MessageRepository extends BaseRepository implements MessagePort {
    private readonly yieldFn: (() => Promise<void>) | undefined;

    /**
     * 行解析分片大小：每片至多解析 50 行（两条 chat 消息 ≈ 一次屏幕页），
     * 片间让步一次——让步次数 O(行数/50)，解析粒度又足够细不至于一次让
     * 步间累积过长。
     */
    private static readonly ROW_PARSE_CHUNK = 50;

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
     * @param yieldFn - 列表行解析（rowToMessage 含 content_json JSON.parse）的
     *   片间让步函数（rollback-large-jank Step 2）：缺省不传 → 直通同步 map，
     *   与现状逐字节等价（desktop/cli/测试零影响）；传入 → 行解析按片（每片
     *   ≤{@link ROW_PARSE_CHUNK} 行）执行、片间 await 让步，防大结果集把
     *   JS 线程变成单个长任务。core 只声明函数类型，由装配方注入具体实现
     *   （mobile 传 createQuantumYield(16)），不反向依赖 RN 模块。
     */
    constructor(tdbcTemplate: TdbcTemplate, yieldFn?: () => Promise<void>) {
        super(tdbcTemplate);
        this.yieldFn = yieldFn;
    }

    async queryByParams(params: MessageQuery, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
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
            return this.mapRows(rows, hooks);
        }
        return new Completed([]);
    }

    async queryById(id: string): Promise<Result<ChatMessageData | null, AppError>> {
        const rows = await this.tdbcTemplate.query(ChatMessageSql.queryById, { id });
        return rows.length === 0 ? Result.ok(null) : rowToMessage(rows[0]!);
    }

    async maxSeqBySession(sessionId: string): Promise<Result<number, AppError>> {
        const rows = await this.tdbcTemplate.query<{ max_seq: number | null }>(ChatMessageSql.maxSeqBySession, { sessionId });
        const maxSeq = rows[0]?.max_seq;
        return Result.ok(maxSeq == null ? 0 : Number(maxSeq));
    }

    async insert(message: ChatMessageData): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(ChatMessageSql.insert, toMessageParams(message));
        return Result.ok(undefined);
    }

    /** rows → ChatMessageData 列表转换：无让路/判停诉求时直通同步 map，有则分片判停 + 让步。 */
    private async mapRows(rows: Row[], hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>> {
        // 入口判停：必然取消时不再做任何一次 JSON.parse。
        const entryHit = hooks?.checkpoint?.();
        if (entryHit == null) {
            // 分片条件：既有让路函数或新注入的同步判停任一存在。桌面/CLI 缺省无
            // yieldFn，但注入了 hooks 时同样要按片判停，否则中断只能等在入口。
            if (this.yieldFn == null && hooks?.checkpoint == null) {
                const mapped: ChatMessageData[] = [];
                for (const row of rows) {
                    const message = rowToMessage(row);
                    if (!message.ok) {
                        return new Failed(message.error);
                    }
                    mapped.push(message.value);
                }
                return new Completed(mapped);
            }
            const messages: ChatMessageData[] = [];
            // 注意：分片步长是类静态常量，须以类名引用（this 上取不到 static
            // 成员——实例方法里 this.ROW_PARSE_CHUNK 运行时是 undefined，会让
            // start += undefined 变 NaN 而静默返回空数组）。
            const chunkSize = MessageRepository.ROW_PARSE_CHUNK;
            for (let start = 0; start < rows.length; start += chunkSize) {
                const end = Math.min(start + chunkSize, rows.length);
                for (let i = start; i < end; i++) {
                    const message = rowToMessage(rows[i]!);
                    if (!message.ok) {
                        return new Failed(message.error);
                    }
                    messages.push(message.value);
                }
                if (end < rows.length) {
                    // 分片边界（紧挨既有 yieldFn 之前）：先同步判停，命中即返回中断、
                    // 不返回半份结果。`hooks?.checkpoint?.()` 未注入时是 undefined，
                    // 判空必须用宽松的 `!= null`——`!== null` 会误判为命中并取 .reason 崩。
                    const hit = hooks?.checkpoint?.();
                    if (hit != null) {
                        return hit;
                    }
                    await this.yieldFn?.();
                }
            }
            return new Completed(messages);
        }
        return entryHit;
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
            let rawJson: string | null | undefined;
            if (changes.raw !== undefined) {
                rawJson = changes.raw == null ? null : JSON.stringify(changes.raw);
            }
            let attachmentsJson: string | null | undefined;
            if (changes.attachments !== undefined) {
                attachmentsJson = changes.attachments == null || changes.attachments.length === 0 ? null : JSON.stringify(changes.attachments);
            }
            const result = await this.tdbcTemplate.execute(ChatMessageSql.updateByParams, {
                id,
                contentJson,
                hidden,
                rawJson,
                attachmentsJson,
                provider: changes.provider,
                providerId: changes.providerId,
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
        // mapRows 共用同一个 yieldFn，装配端只注入一处）。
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
                const parameters = messages.slice(start, end).map((message) => Object.values(toMessageParams(message)));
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
