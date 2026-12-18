/**
 * Usage stats 聚合规则（usage-stats.service 的统计读口收口）。
 *
 * 区间换算、桶稠密化、模型归并、会话工具调用缓存的读/现算/回填都在这层；
 * SQL 封装在 repo/usage-stats（usage_stats.mapper 唯一消费方）。
 * 会话 KKV 直造仓储（「工厂 bind 直通等价」先例）：
 * get 处解包 `?.value ?? null`、set 直通，与 createSessionKkvService 逐字节等价
 * （session-kkv 存储出厂已撤公开桶，装配直调 internal 落点）。
 *
 * @module domain/manager/chat/usage-stats
 */

import type { Row } from "@/api/driver/tdbc.js";
import { DateTime } from "@/api/common/util/datetime.js";
import { MessageContentParse } from "@/internal/domain/component/chat/content/message-content-parser.js";
import { SESSION_KKV_DOMAIN_USAGE_STATS, USAGE_STATS_TOOL_USE_COUNT_KEY } from "@/api/model/session-kkv/session-kkv-domains.js";
import { SqliteSessionKkvRepository } from "@/internal/domain/repository/session-kkv/impl/sqlite-session-kkv.repository.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { SqliteUsageStatsRepository } from "@/internal/domain/repository/usage-stats/impl/sqlite-usage-stats.repository.js";
import type { UsageStatsAggregateParams, UsageStatsRequestPageParams } from "@/internal/domain/repository/usage-stats/port/usage-stats.port.js";
import type {
    SessionUsageDetail,
    SessionUsageLastRequest,
    UsageStatsBucket,
    UsageStatsFilter,
    UsageStatsModelRow,
    UsageStatsQueryData,
    UsageStatsQueryParams,
    UsageStatsRange,
    UsageStatsRequestPage,
    UsageStatsRequestPageQuery,
    UsageStatsRequestRow,
    UsageStatsSummary,
} from "@/internal/domain/model/chat/usage-stats.js";
import {Interrupt, Completed, Failed, Cancelled, Outcome, Replaced} from "@/api/common/errors/outcome.js";
import { ABORT_KEY } from "@/api/model/abort/abort-key.js";
import { AbortRegistry } from "@/internal/domain/component/abort/abort-scope-registry.js";
import { AbortScopeFactory } from "@/internal/domain/component/abort/abort-scope-factory.js";

const log = LogFactory.create("chat.usage-stats");

/** 中断 → Outcome 四分支的短路形态（completed / failed 不在这里产生；manual-compaction.manager 同款）。 */
function statsInterrupted(hit: Interrupt): Outcome<never> {
    return hit.kind === "cancelled" ? new Cancelled(hit.reason) : new Replaced();
}

/** 解析 `YYYY-MM-DD` 为本地日期分量（拒绝溢出日期如 02-30；`label` 用于报错指认字段）。 */
function parseDayLocalDate(dayLocalDate: string, label = "dayLocalDate"): Result<{ year: number; month: number; day: number }, AppError> {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayLocalDate);
    if (match == null) {
        return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { descriptor: { key: "error.usage.invalid_day_format", params: { field: label, value: dayLocalDate } } }));
    }
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const day = Number(match[3]);
    const probe = new Date(year, month, day);
    if (probe.getFullYear() !== year || probe.getMonth() !== month || probe.getDate() !== day) {
        return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { descriptor: { key: "error.usage.invalid_day", params: { field: label, value: dayLocalDate } } }));
    }
    return Result.ok({ year, month, day });
}

/** Usage stats 聚合器：8 类统计读口的聚合与缓存编排。 */
export class UsageStatsAggregator {
    private get repos() { return CoreContainer.get("repositoryManager"); }

    /** 域内自持的取消登记表（`stats:` 键只由 queryStats 登记与 cancelStats 中断，不跨域共享）。 */
    private readonly registry = new AbortRegistry();

    async getSummary(filter: UsageStatsFilter): Promise<Result<UsageStatsSummary, AppError>> {
        const range = this.resolveOptionalRange(filter.range);
        if (!range.ok) {
            return Result.err(range.error);
        }
        const { fromMs, toMs } = range.value;
        const aggregated = await this.repos.get(SqliteUsageStatsRepository).aggregate({ fromMs, toMs, model: filter.model, providerId: filter.providerId });
        if (!aggregated.ok) {
            return Result.err(aggregated.error);
        }
        const row = aggregated.value;
        return Result.ok({
            calls: Number(row.calls),
            promptTokens: Number(row.prompt_tokens),
            completionTokens: Number(row.completion_tokens),
            totalTokens: Number(row.total_tokens),
            cacheReadTokens: Number(row.cache_read_tokens),
            cacheCreationTokens: Number(row.cache_creation_tokens),
            billedInputTokens: Number(row.billed_input_tokens),
            avgFirstTokenMs: row.avg_first_token_ms == null ? null : Number(row.avg_first_token_ms),
            avgTokensPerSecond: row.avg_tokens_per_second == null ? null : Number(row.avg_tokens_per_second),
        });
    }

    async getDailyBuckets(filter: UsageStatsFilter): Promise<Result<UsageStatsBucket[], AppError>> {
        // 日桶序列需要界（桶数随天数线性膨胀），护栏挂在这条查询上而非区间类型。
        if (filter.range == null) {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { descriptor: { key: "error.usage.daily_buckets_range_required" } }));
        }
        const ms = this.resolveDayRangeMs(filter.range);
        if (!ms.ok) {
            return Result.err(ms.error);
        }
        const { fromMs, toMs } = ms.value;
        // 单条 GROUP BY 查询替代旧实现的逐日 N+1：strftime 的 localtime 与
        // JS Date 同用进程本地时区，DST 日按挂钟日归桶；整数除法截到秒不影响
        // 日归属（日界切换发生在整秒的 0 点，毫秒截断不可能跨日）。
        const bucketsResult = await this.repos.get(SqliteUsageStatsRepository).dailyBuckets({ fromMs, toMs, model: filter.model, providerId: filter.providerId });
        if (!bucketsResult.ok) {
            return Result.err(bucketsResult.error);
        }
        const rowByDay = new Map<string, Row>();
        for (const row of bucketsResult.value) {
            rowByDay.set(String(row.day_key), row);
        }
        // JS 侧从 fromDay 起按日历逐日推进（Date 构造器对 DST 安全），
        // 无数据日复用零值行，保证桶序列稠密且首尾闭区间含两端。
        const buckets: UsageStatsBucket[] = [];
        const from = parseDayLocalDate(filter.range.fromDay, "range.fromDay");
        if (!from.ok) {
            return Result.err(from.error);
        }
        for (let cursor = new Date(from.value.year, from.value.month, from.value.day); ; cursor = DateTime.addLocalDays(cursor, 1)) {
            // 本地日期键与 strftime 的 day_key 同构（年份补零 4 位防 <1000 年错位死循环）。
            const dayKey = DateTime.localDayKey(cursor);
            buckets.push(this.toBucket(cursor.getTime(), rowByDay.get(dayKey)));
            if (dayKey === filter.range.toDay) {
                return Result.ok(buckets);
            }
        }
    }

    async getHourlyBuckets(dayLocalDate: string, filter: UsageStatsFilter): Promise<Result<UsageStatsBucket[], AppError>> {
        const parsedDay = parseDayLocalDate(dayLocalDate);
        if (!parsedDay.ok) {
            return Result.err(parsedDay.error);
        }
        const { year, month, day } = parsedDay.value;
        const buckets: UsageStatsBucket[] = [];
        for (let hour = 0; hour < 24; hour++) {
            // 按本地钟点构造桶边界：常规日 24 桶；DST 缺失钟点退化为空桶（零值），
            // 重复钟点自然加宽，均以实际构造结果为准。
            const startMs = new Date(year, month, day, hour).getTime();
            const endMs = new Date(year, month, day, hour + 1).getTime();
            const params: UsageStatsAggregateParams = { fromMs: startMs, toMs: endMs, model: filter.model, providerId: filter.providerId };
            let row: Row | undefined;
            if (startMs < endMs) {
                const aggregated = await this.repos.get(SqliteUsageStatsRepository).aggregate(params);
                if (!aggregated.ok) {
                    return Result.err(aggregated.error);
                }
                row = aggregated.value;
            }
            buckets.push(this.toBucket(startMs, row));
        }
        return Result.ok(buckets);
    }

    async getModelBreakdown(filter: UsageStatsFilter): Promise<Result<UsageStatsModelRow[], AppError>> {
        const range = this.resolveOptionalRange(filter.range);
        if (!range.ok) {
            return Result.err(range.error);
        }
        const { fromMs, toMs } = range.value;
        const breakdown = await this.repos.get(SqliteUsageStatsRepository).modelBreakdown({ fromMs, toMs, model: filter.model, providerId: filter.providerId });
        if (!breakdown.ok) {
            return Result.err(breakdown.error);
        }
        const mapped = breakdown.value.map((row) => ({
            providerId: row.provider_id == null ? null : String(row.provider_id),
            modelName: row.model_name == null ? null : String(row.model_name),
            calls: Number(row.calls),
            promptTokens: Number(row.prompt_tokens),
            completionTokens: Number(row.completion_tokens),
            totalTokens: Number(row.total_tokens),
            cacheReadTokens: Number(row.cache_read_tokens),
            billedInputTokens: Number(row.billed_input_tokens),
        }));
        // provider×model 归并：modelName 不在当前配置集合（listModels 同源查询）
        // 的行与 null 行在该 provider 下归并成一行（各用量字段相加）；
        // providerId 为 null 的历史行不按模型分桶——「未记录服务商 · 各模型」
        // 切片无从辨认也无意义，全部归并为单行（modelName 同置 null，
        // 即使模型名在配置集合内也不独立成行）；providerId 为写入时快照，
        // 不做存在性回查（服务商已删除仍按原 id 归组，展示名解析不到
        // 由 UI 层兜底）。归并后重排保持按用量降序。
        const models = await this.listModels();
        if (!models.ok) {
            return Result.err(models.error);
        }
        const configured = new Set(models.value);
        const merged = new Map<string, UsageStatsModelRow>();
        for (const row of mapped) {
            let modelKey: string | null = null;
            if (row.providerId != null && row.modelName != null && configured.has(row.modelName)) {
                modelKey = row.modelName;
            }
            const key = `${row.providerId ?? ""}\u0000${modelKey ?? ""}`;
            const prev = merged.get(key);
            merged.set(key, {
                providerId: row.providerId,
                modelName: modelKey,
                calls: (prev?.calls ?? 0) + row.calls,
                promptTokens: (prev?.promptTokens ?? 0) + row.promptTokens,
                completionTokens: (prev?.completionTokens ?? 0) + row.completionTokens,
                totalTokens: (prev?.totalTokens ?? 0) + row.totalTokens,
                cacheReadTokens: (prev?.cacheReadTokens ?? 0) + row.cacheReadTokens,
                billedInputTokens: (prev?.billedInputTokens ?? 0) + row.billedInputTokens,
            });
        }
        return Result.ok([...merged.values()].sort((a, b) => b.totalTokens - a.totalTokens || `${a.providerId ?? ""}/${a.modelName ?? ""}`.localeCompare(`${b.providerId ?? ""}/${b.modelName ?? ""}`)));
    }

    async listRequestUsage(filter: UsageStatsFilter, page: UsageStatsRequestPageQuery): Promise<Result<UsageStatsRequestPage, AppError>> {
        const limit = Math.floor(page.limit);
        if (!Number.isFinite(limit) || limit < 1 || limit > 200) {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { descriptor: { key: "error.usage.invalid_page_limit", params: { value: page.limit } } }));
        }
        // NaN/Infinity 会穿透 Math.floor/Math.max 进 SQL 绑定（better-sqlite3
        // 直接抛错），与 limit 同构提前拒收。
        if (!Number.isFinite(page.offset)) {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { descriptor: { key: "error.usage.invalid_page_offset", params: { value: page.offset } } }));
        }
        const offset = Math.max(0, Math.floor(page.offset));
        const range = this.resolveOptionalRange(filter.range);
        if (!range.ok) {
            return Result.err(range.error);
        }
        const { fromMs, toMs } = range.value;
        // total 与行集同用一组筛选谓词：range 缺省时两者都不含时间谓词（全历史）。
        const params: UsageStatsRequestPageParams = { fromMs, toMs, model: filter.model, providerId: filter.providerId, offset, limit };
        const totalResult = await this.repos.get(SqliteUsageStatsRepository).countRequestUsage(params);
        if (!totalResult.ok) {
            return Result.err(totalResult.error);
        }
        const rowsResult = await this.repos.get(SqliteUsageStatsRepository).listRequestUsage(params);
        if (!rowsResult.ok) {
            return Result.err(rowsResult.error);
        }
        return Result.ok({
            rows: rowsResult.value.map(
                (row): UsageStatsRequestRow => ({
                    createdAtMs: Number(row.created_at_ms),
                    modelName: row.model_name == null ? null : String(row.model_name),
                    promptTokens: Number(row.prompt_tokens ?? 0),
                    completionTokens: Number(row.completion_tokens ?? 0),
                    totalTokens: Number(row.total_tokens ?? 0),
                    cacheReadTokens: row.cache_read_tokens == null ? null : Number(row.cache_read_tokens),
                    cacheCreationTokens: row.cache_creation_tokens == null ? null : Number(row.cache_creation_tokens),
                    firstTokenMs: row.first_token_ms == null ? null : Number(row.first_token_ms),
                    durationMs: row.duration_ms == null ? null : Number(row.duration_ms),
                })
            ),
            total: totalResult.value,
        });
    }

    async listModels(): Promise<Result<string[], AppError>> {
        // 选项与服务商配置的模型列表同源（vendor_model_id 去重），
        // 不从 chat_message 历史记录 distinct——历史模型会随模型更替不断堆积。
        return this.repos.get(SqliteUsageStatsRepository).listModels();
    }

    async getSessionUsageDetail(sessionId: string): Promise<Result<SessionUsageDetail, AppError>> {
        if (typeof sessionId !== "string" || sessionId.length === 0) {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { descriptor: { key: "error.usage.session_id_required", params: { value: String(sessionId) } } }));
        }
        // 最近行 + 可见计数两条 SQL 与会话 KKV 缓存读并行。最近行改打账本
        // （usage_record，按 created_at_ms 倒序取首行）——消息被删除/回滚后
        // 账本行仍在，「最近一次请求」不再随内容消失；可见数 SQL 数行
        // （hidden 列判定，只剔 hidden 不筛角色），
        // 它属内容侧读数（随会话删），仍打 chat_message。
        // 工具调用数走会话 KKV `usage_stats.toolUseCount` 缓存（实时算 + 缓存，
        // 失效挂 run/编辑/删除；缓存跟随会话生命周期，
        // fork 新会话天然 miss 重算）；miss 时解压 assistant 行现算并回填——
        // 大会话这笔现算数百毫秒量级，由失效挂点保证只在「真的变了之后」付
        // 一次。会话累计输入/输出已移除（含 hidden 的累计对用户无意义）。
        const [lastResult, visibleResult, cachedRaw] = await Promise.all([this.repos.get(SqliteUsageStatsRepository).lastRequest(sessionId), this.repos.get(SqliteUsageStatsRepository).visibleMessageCount(sessionId), this.repos.get(SqliteSessionKkvRepository).get(sessionId, SESSION_KKV_DOMAIN_USAGE_STATS, USAGE_STATS_TOOL_USE_COUNT_KEY)]);
        if (!lastResult.ok) {
            return Result.err(lastResult.error);
        }
        if (!visibleResult.ok) {
            return Result.err(visibleResult.error);
        }
        if (!cachedRaw.ok) {
            return Result.err(cachedRaw.error);
        }
        const lastRow = lastResult.value;
        const visibleMessageCount = visibleResult.value;
        const cachedToolUseCount = cachedRaw.value?.value ?? null;
        let last: SessionUsageLastRequest | null = null;
        if (lastRow != null) {
            last = {
                // 账本行自带消息 seq 快照；异常缺省按 0（展示层不消费 seq）。
                seq: Number(lastRow.message_seq ?? 0),
                modelName: lastRow.model_name == null ? null : String(lastRow.model_name),
                provider: lastRow.provider == null ? null : String(lastRow.provider),
                promptTokens: Number(lastRow.prompt_tokens ?? 0),
                completionTokens: Number(lastRow.completion_tokens ?? 0),
                cacheReadTokens: lastRow.cache_read_tokens == null ? null : Number(lastRow.cache_read_tokens),
                cacheCreationTokens: lastRow.cache_creation_tokens == null ? null : Number(lastRow.cache_creation_tokens),
                atMs: Number(lastRow.created_at_ms),
            };
        }
        const cached = cachedToolUseCount != null ? Number.parseInt(cachedToolUseCount, 10) : NaN;
        if (Number.isFinite(cached)) {
            return Result.ok({ last, visibleMessageCount, toolUseCount: cached });
        }
        // 缓存 miss：现算 assistant 行（含 hidden 行——累计口径；user 侧
        // tool_result 不计）。只投影 content 列，不选 raw_json/attachments。
        // 坏行（parse 失败）按 0 计并 warn：计数是统计读数，单条历史坏行
        // 不该让整个弹窗报错。
        const assistantRows = await this.repos.get(SqliteUsageStatsRepository).listAssistantMessageContents(sessionId);
        if (!assistantRows.ok) {
            return Result.err(assistantRows.error);
        }
        let toolUseCount = 0;
        // 无 keyword 语义，无粗筛面：全量 parse 为固有成本
        for (const row of assistantRows.value) {
            const parsed = MessageContentParse.parse(String(row.content_json));
            if (!parsed.ok) {
                log.warn(`工具调用现算遇坏行（按 0 计）：${parsed.error.message}`);
                continue;
            }
            for (const block of parsed.value.blocks) {
                if (block.type === "tool_use") {
                    toolUseCount += 1;
                }
            }
        }
        // 回填前复核：现算的数百毫秒里若发生失效
        // （写哨兵空串），miss 时所见原值已变——放弃回填（本次返回值已出，
        // 下次读重算），防止陈旧值覆盖失效结果。已知残余（接受）：
        // miss 时原值本就是哨兵、现算期间再失效（哨兵幂等不可分辨）→ 复核
        // 通过回填陈旧值，窗口延续到下次失效自愈——两次失效夹一次现算的低
        // 概率场景，不引入版本化哨兵。回填 best-effort，失败只影响下次读数。
        try {
            const currentResult = await this.repos.get(SqliteSessionKkvRepository).get(sessionId, SESSION_KKV_DOMAIN_USAGE_STATS, USAGE_STATS_TOOL_USE_COUNT_KEY);
            if (!currentResult.ok) {
                log.warn(`工具调用缓存回填失败（不影响本次读数）：${currentResult.error.message}`);
            } else if ((currentResult.value?.value ?? null) === cachedToolUseCount) {
                const backfilled = await this.repos.get(SqliteSessionKkvRepository).set(sessionId, SESSION_KKV_DOMAIN_USAGE_STATS, USAGE_STATS_TOOL_USE_COUNT_KEY, String(toolUseCount));
                if (!backfilled.ok) {
                    log.warn(`工具调用缓存回填失败（不影响本次读数）：${backfilled.error.message}`);
                }
            }
        } catch (error) {
            log.warn(`工具调用缓存回填失败（不影响本次读数）：${error instanceof Error ? error.message : String(error)}`);
        }
        return Result.ok({ last, visibleMessageCount, toolUseCount });
    }

    /**
   * 六 kind 统计查询编排（desktop usage-stats handler 下沉，§二取消定案）：
   * scope 创建、`ABORT_KEY.usageStats(runId)` 登记（`runId` 缺省只建 scope +
   * deadline、不登记——原 RunScope 边界语义逐字）、range 区间校验（错误键与
   * detail 文案原样）与每 kind 分支/检查点编排（分支入口 + 单条 SQL 完成后
   * 一组检查点，单条 SQL 本身是不可中断窗口）。取消/替换沿 `Outcome` 出，
   * 各读口的业务失败沿 `failed{error}`。
   */
    // nm-style: keep-public — UsageStatsService 端口方法，外部服务经聚合器单点消费；统计查询多 kind 编排。
    async queryStats(params: UsageStatsQueryParams): Promise<Outcome<UsageStatsQueryData>> {
        const range = params.filter.range;
        if (range != null) {
            // 区间校验：格式 / 日历日溢出（02-30 等）/ fromDay ≤ toDay；错误键与 detail 文案原样（desktop usage-stats.ts 原 IPC 边界逐字）。
            const re = /^(\d{4})-(\d{2})-(\d{2})$/;
            for (const [name, day] of [["fromDay", range.fromDay], ["toDay", range.toDay]] as const) {
                const m = re.exec(day);
                if (m == null) {
                    return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: `${name} 须为 YYYY-MM-DD 格式：${day}` }));
                }
                const y = Number(m[1]);
                const mo = Number(m[2]);
                const d = Number(m[3]);
                const parsed = new Date(y, mo - 1, d);
                if (parsed.getFullYear() !== y || parsed.getMonth() !== mo - 1 || parsed.getDate() !== d) {
                    return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: `${name} 不是合法日期：${day}` }));
                }
            }
            if (range.fromDay > range.toDay) {
                return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: `fromDay 不能晚于 toDay：${range.fromDay} > ${range.toDay}` }));
            }
        }
        const key = params.runId != null && params.runId !== "" ? ABORT_KEY.usageStats(params.runId) : null;
        const abortScope = AbortScopeFactory.create(params.timeoutMs !== undefined ? { timeoutMs: params.timeoutMs } : {});
        if (key != null) {
            this.registry.register(key, abortScope);
        }
        try {
            const entry = abortScope.checkpoint();
            if (entry != null) {
                return statsInterrupted(entry);
            }
            switch (params.kind) {
                case "summary": {
                    const summary = await this.getSummary(params.filter);
                    const hit = abortScope.checkpoint();
                    if (hit != null) {
                        return statsInterrupted(hit);
                    }
                    return summary.ok ? new Completed(summary.value) : new Failed(summary.error);
                }
                case "daily": {
                    const buckets = await this.getDailyBuckets(params.filter);
                    const hit = abortScope.checkpoint();
                    if (hit != null) {
                        return statsInterrupted(hit);
                    }
                    return buckets.ok ? new Completed(buckets.value) : new Failed(buckets.error);
                }
                case "hourly": {
                    const buckets = await this.getHourlyBuckets(params.dayLocalDate ?? "", params.filter);
                    const hit = abortScope.checkpoint();
                    if (hit != null) {
                        return statsInterrupted(hit);
                    }
                    return buckets.ok ? new Completed(buckets.value) : new Failed(buckets.error);
                }
                case "modelBreakdown": {
                    const rows = await this.getModelBreakdown(params.filter);
                    const hit = abortScope.checkpoint();
                    if (hit != null) {
                        return statsInterrupted(hit);
                    }
                    return rows.ok ? new Completed(rows.value) : new Failed(rows.error);
                }
                case "models": {
                    const models = await this.listModels();
                    const hit = abortScope.checkpoint();
                    if (hit != null) {
                        return statsInterrupted(hit);
                    }
                    return models.ok ? new Completed(models.value) : new Failed(models.error);
                }
                case "requests": {
                    const page = await this.listRequestUsage(params.filter, { offset: params.offset ?? 0, limit: params.limit ?? 50 });
                    const hit = abortScope.checkpoint();
                    if (hit != null) {
                        return statsInterrupted(hit);
                    }
                    return page.ok ? new Completed(page.value) : new Failed(page.error);
                }
                case "sessionDetail": {
                    const detail = await this.getSessionUsageDetail(params.sessionId ?? "");
                    const hit = abortScope.checkpoint();
                    if (hit != null) {
                        return statsInterrupted(hit);
                    }
                    return detail.ok ? new Completed(detail.value) : new Failed(detail.error);
                }
            }
            // 穷尽性兜底：kind 联合全覆盖，到达即联合扩员未同步（编程错误形态，不入业务失败语义）。
            return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: `unknown stats kind: ${String(params.kind)}` }));
        } finally {
            if (key != null) {
                this.registry.unregister(key, abortScope);
            }
            abortScope.dispose();
        }
    }

    /** 取消在途统计查询（kind `stats`）：对未登记 runId 静默 no-op。 */
    // nm-style: keep-public — 取消登记入口：与 queryStats 配对的取消成员，由服务层转发调用。
    cancelStats(runId: string): void {
        this.registry.abort(ABORT_KEY.usageStats(runId));
    }

    /**
   * 把 `{fromDay, toDay}` 闭区间换算为毫秒半开区间：
   * `[fromDay 本地 0 点, toDay+1 本地 0 点)`。日期格式与合法性由
   * parseDayLocalDate 校验（拒绝 02-30 等溢出日期），fromDay 晚于
   * toDay 抛错；闭区间的双端含由 toMs 取 toDay 次日 0 点保证。
   */
    private resolveDayRangeMs(range: UsageStatsRange): Result<{ fromMs: number; toMs: number }, AppError> {
        const from = parseDayLocalDate(range.fromDay, "range.fromDay");
        if (!from.ok) {
            return Result.err(from.error);
        }
        const to = parseDayLocalDate(range.toDay, "range.toDay");
        if (!to.ok) {
            return Result.err(to.error);
        }
        const fromStart = new Date(from.value.year, from.value.month, from.value.day);
        const toStart = new Date(to.value.year, to.value.month, to.value.day);
        if (fromStart.getTime() > toStart.getTime()) {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { descriptor: { key: "error.usage.from_after_to", params: { from_day: range.fromDay, to_day: range.toDay } } }));
        }
        return Result.ok({
            fromMs: fromStart.getTime(),
            toMs: DateTime.addLocalDays(toStart, 1).getTime(),
        });
    }

    /** range 缺省 → (null, null)，聚合/流水查询不限时间（全历史）。 */
    private resolveOptionalRange(range: UsageStatsRange | undefined): Result<{ fromMs: number | null; toMs: number | null }, AppError> {
        if (range == null) {
            return Result.ok({ fromMs: null, toMs: null });
        }
        const ms = this.resolveDayRangeMs(range);
        if (!ms.ok) {
            return Result.err(ms.error);
        }
        return Result.ok(ms.value);
    }

    private toBucket(bucketStartMs: number, row: Row | undefined): UsageStatsBucket {
        // 无数据桶复用零值行（ZERO_AGG_ROW 的语义由仓储 aggregate 缺省承接；
        // 这里对「桶行缺失」就地归零，字段与零值聚合行同构）。
        const source: Row = row ?? { calls: 0, prompt_tokens: 0, completion_tokens: 0, cache_read_tokens: 0, cache_creation_tokens: 0, billed_input_tokens: 0, avg_first_token_ms: null, avg_tokens_per_second: null };
        return {
            bucketStartMs,
            calls: Number(source.calls),
            promptTokens: Number(source.prompt_tokens),
            completionTokens: Number(source.completion_tokens),
            cacheReadTokens: Number(source.cache_read_tokens),
            cacheCreationTokens: Number(source.cache_creation_tokens),
            billedInputTokens: Number(source.billed_input_tokens),
            avgFirstTokenMs: source.avg_first_token_ms == null ? null : Number(source.avg_first_token_ms),
            avgTokensPerSecond: source.avg_tokens_per_second == null ? null : Number(source.avg_tokens_per_second),
        };
    }
}
