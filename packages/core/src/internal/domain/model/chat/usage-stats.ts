import type { Row } from "@/api/driver/tdbc.js";
import { MessageUsage } from "@/api/model/message/message-usage.js";

/**
 * Usage stats 数据类型（接口在 api/service/chat/port，数据类型归 model）。
 *
 * @module domain/model/chat/usage-stats
 */

/**
 * 统计时间范围：本地自然日闭区间。
 *
 * `fromDay` / `toDay` 均为本地时区日期 `YYYY-MM-DD`，双端含（闭区间）。
 * 服务层内部换算为 `[fromDay 本地 0 点, toDay+1 本地 0 点)` 毫秒半开区间
 * 参与查询，毫秒值不出现在对外契约。校验仅两项：日期格式/合法性
 * （拒绝 02-30 等溢出日期）与 `fromDay ≤ toDay`；「近 7/30 天」「今天」
 * 等命名窗口由应用层算出具体日期后传入。
 */
export interface UsageStatsRange {
    readonly fromDay: string;
    readonly toDay: string;
}

/**
 * 统计筛选条件。
 *
 * `model` 三态：
 * - `undefined`：全部模型；
 * - `null`：只统计「其他」桶——`model_name IS NULL`，或 `model_name`
 *   不在当前已保存模型集合（`llm_saved_model.vendor_model_id`）内的历史行
 *   （如中转站标注名、已下线模型）；
 * - 具体字符串：只统计 `model_name` 相等的行。
 */
export interface UsageStatsFilter {
    /**
   * 时间范围：缺省语义按查询分级——`getSummary` / `getModelBreakdown` /
   * `listRequestUsage` 不限时间（全历史）；`getDailyBuckets` 必填，
   * 否则以 `err` 返回 `CHAT_INVALID_ARGUMENT`（日桶序列需要界）。
   */
    readonly range?: UsageStatsRange;
    readonly model?: string | null;
    /**
   * 服务商筛选（与 model 复合）：
   * - `undefined`：全部服务商；
   * - `null`：只统计「其他」桶——`provider_id IS NULL` 的历史行
   *   （provider_id 写入时快照，新版本起每条 assistant 行均携带）；
   * - 具体字符串：只统计 `provider_id` 相等的行（服务商已删除仍按
   *   原 id 匹配，展示名由 UI 层解析兑底）。
   */
    readonly providerId?: string | null;
}

/** 范围内汇总（命中率由展示层用 cacheReadTokens / billedInputTokens 计算）。 */
export interface UsageStatsSummary {
    readonly calls: number;
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly totalTokens: number;
    readonly cacheReadTokens: number;
    readonly cacheCreationTokens: number;
    /**
   * 计费口径全部输入：anthropic 行为 prompt + cache_read + cache_creation，
   * 其余协议为 prompt；仅对 cache 列非 NULL 的行求和（缺失行不入分母）。
   */
    readonly billedInputTokens: number;
    /**
   * 平均首字延迟（ms）：AVG(first_token_ms)，仅对非 NULL 行求均值；
   * 非流式请求的 first_token_ms = duration_ms（按完成时刻计），
   * 会进入均值。存量数据全 NULL 时返回 null（UI 空态依据）。
   */
    readonly avgFirstTokenMs: number | null;
    /**
   * 平均 token 速率（tokens/s）：SUM(completion_tokens) ÷
   * SUM(duration_ms − first_token_ms) / 1000 的加权口径，仅统计两列
   * 非 NULL 且 duration_ms > first_token_ms 的行（排除等待首字的纯生成
   * 速率；非流式行 first=duration 不入分母）。无有效行为 null。
   */
    readonly avgTokensPerSecond: number | null;
}

/** 天或小时桶（`bucketStartMs` 为桶起点，本地时区边界）。 */
export interface UsageStatsBucket {
    readonly bucketStartMs: number;
    readonly calls: number;
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly cacheReadTokens: number;
    readonly cacheCreationTokens: number;
    readonly billedInputTokens: number;
    /** 桶内平均首字延迟（ms）；无有效行为 null（口径同 UsageStatsSummary）。 */
    readonly avgFirstTokenMs: number | null;
    /** 桶内平均 token 速率（tokens/s）；无有效行为 null（口径同 UsageStatsSummary）。 */
    readonly avgTokensPerSecond: number | null;
}

/**
 * 分服务商×模型汇总行（`providerId` 为写入时快照的服务商配置 id，
 * null 表示未记录的历史行；`modelName` 为 null 表示该服务商下的
 * 「其他模型」桶：未记录行与不在当前已保存模型集合内的行归并成一行）。
 */
export interface UsageStatsModelRow {
    readonly providerId: string | null;
    readonly modelName: string | null;
    readonly calls: number;
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly totalTokens: number;
    readonly cacheReadTokens: number;
    readonly billedInputTokens: number;
}

/**
 * 请求流水行（账本一行 = 一次带 token 真值的 LLM 请求）。
 *
 * 数据源为 usage_record（独立账本）：行不随会话/消息删除消失，删除后的
 * 历史请求照常出现在流水里。
 */
export interface UsageStatsRequestRow {
    /** 请求完成落库时刻（本地时区展示）。 */
    readonly createdAtMs: number;
    readonly modelName: string | null;
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly totalTokens: number;
    readonly cacheReadTokens: number | null;
    readonly cacheCreationTokens: number | null;
    readonly firstTokenMs: number | null;
    readonly durationMs: number | null;
}

/** 请求流水分页查询入参。 */
export interface UsageStatsRequestPageQuery {
    readonly offset: number;
    /** 每页条数（服务层限制 1–200）。 */
    readonly limit: number;
}

/** 请求流水分页结果。 */
export interface UsageStatsRequestPage {
    readonly rows: readonly UsageStatsRequestRow[];
    /** 符合筛选的总条数（供 UI 判断是否还有下一页）。 */
    readonly total: number;
}

/**
 * 会话详情 · 最近一次请求：该会话在账本（usage_record）里落库时刻最新的一行
 * （`seq` 为写入时快照的 assistant 消息 seq，消息删除后仍保留——账本与内容
 * 分离；OpenAI/Gemini 等无 cache_creation 概念的协议 cache 列为 null，展示层
 * 出「—」；`atMs` 为该行落库时刻，本地时区展示）。
 *
 * 空值口径：本会话无任何账本行时为 null——含全新会话与 fork 出的会话
 * （复制的消息不记账，见 usage-record-schema 模块注释），在其自身首次新请求
 * 前保持 null，属预期行为。
 */
export class SessionUsageLastRequest {
    readonly seq: number;
    readonly modelName: string | null;
    readonly provider: string | null;
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly cacheReadTokens: number | null;
    readonly cacheCreationTokens: number | null;
    readonly atMs: number;
    /** 账本行的 token 明细（上下文占用估算拿它当基线）；行上没有 token 列时为 undefined。 */
    readonly usage: MessageUsage | undefined;

    /** 入参是 usage_record 的一行（下划线列名）；数值列缺失按 0，可空列缺失按 null。 */
    constructor(row: Row) {
        // 账本行自带消息 seq 快照；异常缺省按 0（展示层不消费 seq）。
        this.seq = Number(row.message_seq ?? 0);
        this.modelName = row.model_name == null ? null : String(row.model_name);
        this.provider = row.provider == null ? null : String(row.provider);
        this.promptTokens = Number(row.prompt_tokens ?? 0);
        this.completionTokens = Number(row.completion_tokens ?? 0);
        this.cacheReadTokens = row.cache_read_tokens == null ? null : Number(row.cache_read_tokens);
        this.cacheCreationTokens = row.cache_creation_tokens == null ? null : Number(row.cache_creation_tokens);
        this.atMs = Number(row.created_at_ms);
        this.usage = MessageUsage.fromRow(row);
    }
}

/**
 * 上下文占用读数的来源档位：
 * - `measured`（真实）：账本（usage_record）里查到该会话、该模型最近一次请求的记录作基线，
 *   基线取服务商返回的真实归一输入 token，它对应的消息还在可见历史里时，其后的消息按权重估增量；
 * - `estimated`（估算）：没有可用基线（该模型还没发过请求、换了模型、基线消息已不在可见历史里），
 *   对整个可见上下文按权重估。
 */
export type ContextUsageSource = "measured" | "estimated";

/** 上下文占用读数（弹窗占用行、指标条与压缩阈值判定共用的同一份计算）。 */
export interface ContextUsage {
    readonly tokenCount: number;
    /** 模型上下文窗口（取自本次所用模型的设置）。 */
    readonly contextWindow: number;
    readonly source: ContextUsageSource;
}

/** 会话累计读数（SessionUsageManager.sessionSummary 的返回体）。 */
export interface SessionUsageSummary {
    /** 可见口径消息数（hidden 剔除，不筛角色）。 */
    readonly visibleMessageCount: number;
    /** 可见消息里的 `tool_use` 块总数（现算，不走缓存）。 */
    readonly toolUseCount: number;
    readonly contextUsage: ContextUsage;
}

/**
 * 会话维度用量详情（metric-detail-sheet 弹窗数据）：最近一次请求 + 会话累计
 * （可见消息数、工具调用数、上下文占用）。占用行与指标条出自同一份计算
 * （SessionUsageManager）。空会话返回
 * `{last: null, visibleMessageCount: 0, toolUseCount: 0, contextUsage: 估算档}`。
 */
export interface SessionUsageDetail {
    readonly last: SessionUsageLastRequest | null;
    /** 可见口径消息数（hidden 剔除，不筛角色）。 */
    readonly visibleMessageCount: number;
    /** 全部消息（含 hidden）里的 `tool_use` 块总数（现算，不走缓存）。 */
    readonly toolUseCount: number;
    readonly contextUsage: ContextUsage;
}

/** 统计查询 kind（统计页五类；会话详情走独立读口 getSessionUsageDetail，不经 queryStats）。 */
export type UsageStatsQueryKind = "summary" | "daily" | "hourly" | "modelBreakdown" | "models" | "requests";

/** queryStats 调用参数（desktop usage-stats handler 编排下沉；桌面现值 `timeoutMs: 120_000` 由参数承载）。 */
export interface UsageStatsQueryParams {
    readonly kind: UsageStatsQueryKind;
    readonly filter: UsageStatsFilter;
    /** kind `hourly` 的本地日（缺省传空串由服务层日期校验拒绝——原 handler 语义逐字）。 */
    readonly dayLocalDate?: string;
    /** kind `requests` 分页（缺省 0/50 与 renderer 侧默认页大小一致——原 handler 语义逐字）。 */
    readonly offset?: number;
    readonly limit?: number;
    /** 取消登记键尾段（`ABORT_KEY.usageStats(runId)`）；缺省时只建 scope + deadline、不登记（既有语义）。 */
    readonly runId?: string;
    /** 任务级 deadline（桌面现值 120_000 逐字透传）；缺省不设。 */
    readonly timeoutMs?: number;
}

/** queryStats completed 的五 kind 核心返回体联合（kind ↔ data 配对由实现内同一 switch 保证）。 */
export type UsageStatsQueryData = UsageStatsSummary | UsageStatsBucket[] | UsageStatsModelRow[] | string[] | UsageStatsRequestPage;
