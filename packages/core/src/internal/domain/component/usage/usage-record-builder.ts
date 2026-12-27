/**
 * 从消息构建用量账本行。
 *
 * @module domain/component/usage/usage-record-builder
 */

import type { StoredNovelMasterChatMessage } from "@/api/model/message/message.js";
import type { UsageRecordInsert } from "../../model/usage/usage-record.js";

/** 本轮运行解析出的服务商 / 模型快照（账本三列来源；不在消息行上，消息删掉这列后仍要完整落账本）。 */
export type UsageRecordSource = Pick<UsageRecordInsert, "provider" | "providerId" | "modelName">;

export const UsageRecord = {
    /**
   * 把一条刚落库的消息映射为账本行；不满足入账条件时返回 null。
   *
   * 入账条件（与旧统计口径 USAGE_NOT_NULL_SQL 同源，保证数字口径不漂移）：
   * ① `role === "assistant"`——usage 只由 agent 回合的 assistant 消息携带；
   * ② prompt / completion 至少一侧非空——无 token 真值的请求（三方网关不给
   * usage、非流式无上报）不入账本，旧口径下这些行同样不计任何求和与次数。
   *
   * 协议 / 服务商配置 id / 模型名由调用方随本轮运行解析结果给（`source`）；其余统计列
   * （total / cache / 耗时）原样快照，缺省记 NULL——口径由读侧 SQL 决定，账本侧不做二次加工。
   *
   * nm-style: keep-public — 入账条件（assistant ∧ token 真值，与读侧 USAGE_NOT_NULL_SQL 同源防漂移）由本方法单点把关；唯一生产调用方 usage-record.manager 的落库链只消费账本行，内联会把入账口径搬进 manager。
 */
    buildFromMessage(message: StoredNovelMasterChatMessage, source: UsageRecordSource): UsageRecordInsert | null {
        if (message.role !== "assistant") {
            return null;
        }
        const usage = message.usage;
        if (usage == null) {
            return null;
        }
        if (usage.promptTokens == null && usage.completionTokens == null) {
            return null;
        }
        return {
            sessionId: message.sessionId,
            messageSeq: message.seq,
            provider: source.provider,
            providerId: source.providerId,
            modelName: source.modelName,
            promptTokens: usage.promptTokens ?? null,
            completionTokens: usage.completionTokens ?? null,
            totalTokens: usage.totalTokens ?? null,
            cacheReadTokens: usage.cacheReadTokens ?? null,
            cacheCreationTokens: usage.cacheCreationTokens ?? null,
            firstTokenMs: usage.firstTokenMs ?? null,
            durationMs: usage.durationMs ?? null,
            createdAtMs: message.createdAtMs,
        };
    },
} as const;
