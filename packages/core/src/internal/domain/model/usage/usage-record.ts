/**
 * 用量账本行模型（usage_record）。
 *
 * @module domain/model/usage/usage-record
 */
import type { NovelMasterChatMessage } from "@/api/model/message/message.js";
import type { MessageUsage } from "@/api/model/message/message-usage.js";

/**
 * 账本三列的来源快照：本轮运行解析出的服务商协议 / 服务商配置 id / 模型名。
 * 消息上的 usage 只有 token 与耗时，这三样由调用方随消息一起给；写入时记下，服务商删除 / 改名不回写历史行。
 */
export type UsageRecordSource = Pick<UsageRecord, "provider" | "providerId" | "modelName">;

/**
 * 待落库的一行账本（`id` 自增由库生成，不在此列）。
 *
 * 列名与 `chat_message` 的统计列同名同义（见 usage-record-schema），统计读口的聚合与筛选 SQL 因此可原样复用。
 * 「缺 token 真值的请求不入账本」这条入账条件由记账的调用方把关（与统计口径 USAGE_NOT_NULL_SQL 同源）；
 * 耗时类列独立可空。
 */
export class UsageRecord {
    /** 溯源：产生本请求的会话；会话删除后本行保留。 */
    readonly sessionId: string | null;
    /** 溯源：本请求对应的 assistant 消息在会话内的 seq。 */
    readonly messageSeq: number | null;
    /** 协议快照（anthropic/openai/gemini）：命中率分母的 anthropic 加法项依据。 */
    readonly provider: string | null;
    /** 服务商配置 id 快照。 */
    readonly providerId: string | null;
    readonly modelName: string | null;
    readonly promptTokens: number | null;
    readonly completionTokens: number | null;
    readonly totalTokens: number | null;
    readonly cacheReadTokens: number | null;
    readonly cacheCreationTokens: number | null;
    readonly firstTokenMs: number | null;
    readonly durationMs: number | null;
    /** 请求完成落库时刻（统计时间轴与桶归属依据）。 */
    readonly createdAtMs: number;

    /** 由刚落库的那条 assistant 消息、它的用量和本轮的来源快照组成；缺失的统计列记 null。 */
    constructor(usage: MessageUsage, message: NovelMasterChatMessage, source: UsageRecordSource) {
        this.sessionId = message.sessionId;
        this.messageSeq = message.seq;
        this.provider = source.provider;
        this.providerId = source.providerId;
        this.modelName = source.modelName;
        this.promptTokens = usage.promptTokens ?? null;
        this.completionTokens = usage.completionTokens ?? null;
        this.totalTokens = usage.totalTokens ?? null;
        this.cacheReadTokens = usage.cacheReadTokens ?? null;
        this.cacheCreationTokens = usage.cacheCreationTokens ?? null;
        this.firstTokenMs = usage.firstTokenMs ?? null;
        this.durationMs = usage.durationMs ?? null;
        this.createdAtMs = message.createdAtMs;
    }
}
