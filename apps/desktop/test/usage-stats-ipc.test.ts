/**
 * Usage stats IPC handler（spec T-S6 + service-rules 取消编排下沉后的 handler 部分）：
 * - 统计页五种 kind 经 handler 组装 filter 后单点转发 `rt.usageStats.queryStats`
 *   （kind / filter / dayLocalDate / offset / limit / runId / timeoutMs
 *   120s 现值透传；缺省字段 undefined 原样交核心，回落语义随编排住核心）；
 * - 会话详情 kind:"sessionDetail"（IPC 请求形态不变）直转服务层
 *   `rt.usageStats.getSessionUsageDetail`（sessionId 透传，空串回落住 handler）；
 * - core 返回体 → shared DTO 显式映射（新指标 null 保真透传、modelName null 透传）；
 * - modelBreakdown 的 provider×model 复合行原样透传（不按 modelName 归并——饼图以
 *   复合维度展示，同名模型多服务商保持多行）；
 * - range 区间校验（格式 / 02-30 溢出 / fromDay ≤ toDay）随编排住核心 queryStats：
 *   本文件用真核心聚合器（dist 深引——校验段不触仓储，不解析仓储依赖）过 handler 全链，
 *   钉住「非法区间沿 IpcResult error 收口、文案逐字」；
 * - filter 无 range 时透传为无 range 的 core filter（summary/requests 等全历史语义）；
 * - core 编排 failed Outcome 时经 formatIpcError 包成 IpcResult error 形态。
 *
 * runtime mock 走 module hook：先把 desktop-runtime-singleton 重定向到
 * usage-stats-runtime-stub.mjs（从 globalThis 取 stub runtime），再动态导入 handler，
 * 与 fetch-models-modal.test.tsx 的 register-then-import 范式一致。
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import { describe, it } from "node:test";

import type { UsageStatsFilterDto } from "../shared/ipc-types.js";
import { AppError } from "@novel-master/core/common";
import { coreT } from "../shared/logic/core-i18n.js";
import { UsageStatsAggregator } from "../../../packages/core/dist/internal/domain/manager/chat/usage-stats.manager.js";
import { DefaultUsageStatsService } from "../../../packages/core/dist/api/service/chat/impl/usage-stats.service.js";

register(new URL("./usage-stats-runtime-hook.mjs", import.meta.url));
const { UsageStats } = await import(
    "../src/main/ipc/handlers/usage-stats.js"
);

/** stub service 的 core 返回体样例（字段与 core UsageStats* 一致）。 */
const SUMMARY = {
    calls: 12,
    promptTokens: 1000,
    completionTokens: 2000,
    totalTokens: 3000,
    cacheReadTokens: 400,
    cacheCreationTokens: 600,
    billedInputTokens: 2000,
    avgFirstTokenMs: 850.5,
    avgTokensPerSecond: 42.25,
};

const BUCKETS = [
    {
        bucketStartMs: 1_800_000_000_000,
        calls: 2,
        promptTokens: 100,
        completionTokens: 200,
        cacheReadTokens: 40,
        cacheCreationTokens: 60,
        billedInputTokens: 200,
        avgFirstTokenMs: 620,
        avgTokensPerSecond: 33.5,
    },
    {
        bucketStartMs: 1_800_086_400_000,
        calls: 1,
        promptTokens: 10,
        completionTokens: 20,
        cacheReadTokens: 4,
        cacheCreationTokens: 6,
        billedInputTokens: 20,
        // 存量 NULL 行：两新指标 null 保真透传
        avgFirstTokenMs: null,
        avgTokensPerSecond: null,
    },
];

const MODEL_ROWS = [
    {
        providerId: null,
        modelName: null,
        calls: 5,
        promptTokens: 500,
        completionTokens: 600,
        totalTokens: 1100,
        cacheReadTokens: 0,
        billedInputTokens: 500,
    },
    {
        providerId: "p1",
        modelName: "gpt-4o",
        calls: 7,
        promptTokens: 500,
        completionTokens: 1400,
        totalTokens: 1900,
        cacheReadTokens: 400,
        billedInputTokens: 500,
    },
];

const REQUEST_PAGE = {
    rows: [
        {
            createdAtMs: 1_800_000_000_000,
            modelName: "gpt-4o",
            promptTokens: 100,
            completionTokens: 200,
            totalTokens: 300,
            cacheReadTokens: 40,
            cacheCreationTokens: 60,
            firstTokenMs: 620,
            durationMs: 8_000,
        },
        {
            createdAtMs: 1_799_900_000_000,
            // 存量 NULL 行：timing/cache 字段 null 保真透传
            modelName: null,
            promptTokens: 10,
            completionTokens: 20,
            totalTokens: 30,
            cacheReadTokens: null,
            cacheCreationTokens: null,
            firstTokenMs: null,
            durationMs: null,
        },
    ],
    total: 12,
};

/** kind=sessionDetail 的 core 返回体样例（字段与 core SessionUsageDetail 一致；
 *  会话累计输入/输出已随 totals 字段移除，2026-09-29 拍板）。 */
const SESSION_DETAIL = {
    last: {
        seq: 7,
        modelName: "claude-x",
        provider: "anthropic",
        promptTokens: 100,
        completionTokens: 40,
        cacheReadTokens: 2048,
        cacheCreationTokens: null,
        atMs: 1_800_000_000_000,
    },
    visibleMessageCount: 9,
    toolUseCount: 3,
    contextUsage: {
        tokenCount: 24_576,
        contextWindow: 131_072,
        source: "provider",
    },
};

interface RecordedCall {
    method: string;
    args: unknown[];
}

/** queryStats 收到的编排参数（handler → core 单点转发的全部字段；断言逐字段对照）。 */
interface RecordedQueryStatsParams {
    kind: string;
    filter: unknown;
    dayLocalDate?: string;
    offset?: number;
    limit?: number;
    runId?: string;
    timeoutMs?: number;
}

/**
 * 记录转发参数并回样例数据的 stub service（统计页五 kind 走 queryStats 返回
 * Outcome；sessionDetail 走 getSessionUsageDetail 返回 Result——handler 的
 * 两个取数触点都钉住）：summaryError 注入 failed Outcome（handler 的 failed →
 * IpcResult error 转码用），modelRows / sessionDetail 返回体可注入。
 */
function makeStubUsageStats(
    calls: RecordedCall[],
    summaryError?: Error,
    modelRows?: unknown[],
    sessionDetail: unknown = SESSION_DETAIL
): {
    usageStats: unknown;
} {
    // 编排下沉（service-rules §二取消定案）后 service 返回 Outcome；known 失败
    // 沿 failed 分支交给 handler 的 RunScope.abortable 三分派转码。
    const cannedByKind: Record<string, () => unknown> = {
        summary: () => (summaryError ? { kind: "failed", error: summaryError } : { kind: "completed", value: SUMMARY }),
        daily: () => ({ kind: "completed", value: BUCKETS }),
        hourly: () => ({ kind: "completed", value: BUCKETS }),
        modelBreakdown: () => ({ kind: "completed", value: modelRows ?? MODEL_ROWS }),
        models: () => ({ kind: "completed", value: ["gpt-4o", "claude-3-5-sonnet"] }),
        requests: () => ({ kind: "completed", value: REQUEST_PAGE }),
    };
    const usageStats = {
        queryStats: async (params: RecordedQueryStatsParams) => {
            calls.push({ method: "queryStats", args: [params] });
            const canned = cannedByKind[params.kind];
            if (canned == null) {
                return { kind: "failed", error: new AppError("INFRA_UNEXPECTED_ERROR", { detail: `unknown stats kind: ${String(params.kind)}` }) };
            }
            return canned();
        },
        getSessionUsageDetail: async (sessionId: string) => {
            calls.push({ method: "getSessionUsageDetail", args: [sessionId] });
            return { ok: true, value: sessionDetail };
        },
    };
    return { usageStats };
}

/** 挂 stub runtime 到 globalThis（hook 替身从这里取），返回记录数组。 */
function installStubRuntime(
    summaryError?: Error,
    modelRows?: unknown[],
    sessionDetail?: unknown
): RecordedCall[] {
    const calls: RecordedCall[] = [];
    const g = globalThis as unknown as {
        __usageStatsTestRuntime?: unknown;
    };
    g.__usageStatsTestRuntime = makeStubUsageStats(
        calls,
        summaryError,
        modelRows,
        sessionDetail
    );
    return calls;
}

const RANGE_FILTER: UsageStatsFilterDto = {
    range: { fromDay: "2026-08-24", toDay: "2026-08-30" },
};

/**
 * handler → queryStats 的预期转发参数（缺省字段 undefined 原样透传——0/50 分页
 * 回落与 hourly 的空串回落都随编排住核心，IPC 层不再代填）。
 */
function expectParams(kind: string, filter: unknown, extra: Partial<RecordedQueryStatsParams> = {}): RecordedQueryStatsParams {
    return { kind, filter, dayLocalDate: undefined, offset: undefined, limit: undefined, runId: undefined, timeoutMs: 120_000, ...extra };
}

/**
 * 真 core 编排的 stub runtime（区间校验 / 缺 sessionId 拒绝这类「编排在核心」的
 * 行为用真聚合器 / 真服务过 handler 全链；校验段不触仓储——聚合器与服务零参
 * 构造，仓储依赖经登记表惰性解析，先回到校验失败或服务层早退，不会走到 SQL）。
 */
function installRealQueryStatsRuntime(): void {
    const aggregator = new UsageStatsAggregator();
    const service = new DefaultUsageStatsService();
    const g = globalThis as unknown as { __usageStatsTestRuntime?: unknown };
    g.__usageStatsTestRuntime = { usageStats: { queryStats: aggregator.queryStats.bind(aggregator), getSessionUsageDetail: service.getSessionUsageDetail.bind(service) } };
}

describe("usage stats IPC handler（T-S6 + Step 2 适配）", () => {
    it("kind=summary 转发 queryStats，区间 DTO 逐字段映射（summary 无 today 子对象）", async () => {
        const calls = installStubRuntime();
        const res = await UsageStats.handleQuery({
            kind: "summary",
            filter: RANGE_FILTER,
        });
        assert.equal(res.ok, true);
        if (!res.ok) {
            return;
        }
        assert.deepEqual(res.data, {
            calls: 12,
            promptTokens: 1000,
            completionTokens: 2000,
            totalTokens: 3000,
            cacheReadTokens: 400,
            cacheCreationTokens: 600,
            billedInputTokens: 2000,
            avgFirstTokenMs: 850.5,
            avgTokensPerSecond: 42.25,
        });
        assert.deepEqual(calls, [
            {
                method: "queryStats",
                args: [expectParams("summary", { range: { fromDay: "2026-08-24", toDay: "2026-08-30" } })],
            },
        ]);
    });

    it("filter 无 range 时透传为无 range 的 core filter（model 三态保留）", async () => {
        const calls = installStubRuntime();
        const res = await UsageStats.handleQuery({
            kind: "requests",
            filter: { model: null },
        });
        assert.equal(res.ok, true);
        if (!res.ok) {
            return;
        }
        assert.deepEqual(res.data, REQUEST_PAGE);
        assert.deepEqual(calls, [
            {
                method: "queryStats",
                args: [expectParams("requests", { model: null })],
            },
        ]);
    });

    it("kind=daily 转发 getDailyBuckets，bucket 数组逐字段映射（model:null 三态保留）", async () => {
        const calls = installStubRuntime();
        const res = await UsageStats.handleQuery({
            kind: "daily",
            filter: {
                range: { fromDay: "2026-08-01", toDay: "2026-08-30" },
                model: null,
            },
        });
        assert.equal(res.ok, true);
        if (!res.ok) {
            return;
        }
        assert.deepEqual(res.data, BUCKETS);
        assert.deepEqual(calls, [
            {
                method: "queryStats",
                args: [expectParams("daily", {
                    range: { fromDay: "2026-08-01", toDay: "2026-08-30" },
                    model: null,
                })],
            },
        ]);
    });

    it("kind=hourly 转发 queryStats，dayLocalDate 透传", async () => {
        const calls = installStubRuntime();
        const res = await UsageStats.handleQuery({
            kind: "hourly",
            filter: RANGE_FILTER,
            dayLocalDate: "2026-08-23",
        });
        assert.equal(res.ok, true);
        assert.deepEqual(calls, [
            {
                method: "queryStats",
                args: [expectParams("hourly", { range: { fromDay: "2026-08-24", toDay: "2026-08-30" } }, { dayLocalDate: "2026-08-23" })],
            },
        ]);
    });

    it("kind=hourly 缺 dayLocalDate 时 undefined 原样透传（空串回落随编排进核心）", async () => {
        const calls = installStubRuntime();
        const res = await UsageStats.handleQuery({
            kind: "hourly",
            filter: RANGE_FILTER,
        });
        assert.equal(res.ok, true);
        assert.deepEqual(calls, [
            {
                method: "queryStats",
                args: [expectParams("hourly", { range: { fromDay: "2026-08-24", toDay: "2026-08-30" } })],
            },
        ]);
    });

    it("kind=modelBreakdown 转发 getModelBreakdown，providerId/modelName null 透传", async () => {
        const calls = installStubRuntime();
        const res = await UsageStats.handleQuery({
            kind: "modelBreakdown",
            filter: {
                range: { fromDay: "2026-08-24", toDay: "2026-08-25" },
                model: "gpt-4o",
            },
        });
        assert.equal(res.ok, true);
        if (!res.ok) {
            return;
        }
        assert.deepEqual(res.data, MODEL_ROWS);
        assert.deepEqual(calls, [
            {
                method: "queryStats",
                args: [expectParams("modelBreakdown", {
                    range: { fromDay: "2026-08-24", toDay: "2026-08-25" },
                    model: "gpt-4o",
                })],
            },
        ]);
    });

    it("kind=modelBreakdown 同名模型多服务商保持多行原样透出（饼图复合维度）", async () => {
        // core 按 (providerId, modelName) 复合分组，同名模型多服务商各返回一行；
        // DTO 侧原样透传（不再按 modelName 归并），renderer 饼图按复合维度展示。
        const rows = [
            {
                providerId: "p1",
                modelName: "gpt-4o",
                calls: 3,
                promptTokens: 100,
                completionTokens: 200,
                totalTokens: 300,
                cacheReadTokens: 40,
                billedInputTokens: 120,
            },
            {
                providerId: "p2",
                modelName: "gpt-4o",
                calls: 4,
                promptTokens: 500,
                completionTokens: 900,
                totalTokens: 1400,
                cacheReadTokens: 60,
                billedInputTokens: 480,
            },
        ];
        const calls = installStubRuntime(undefined, rows);
        const res = await UsageStats.handleQuery({
            kind: "modelBreakdown",
            filter: RANGE_FILTER,
        });
        assert.equal(res.ok, true);
        if (!res.ok) {
            return;
        }
        assert.deepEqual(res.data, rows);
        assert.deepEqual(calls, [
            {
                method: "queryStats",
                args: [expectParams("modelBreakdown", { range: { fromDay: "2026-08-24", toDay: "2026-08-30" } })],
            },
        ]);
    });

    it("kind=models 转发 queryStats，字符串数组原样返回", async () => {
        const calls = installStubRuntime();
        const res = await UsageStats.handleQuery({
            kind: "models",
            filter: RANGE_FILTER,
        });
        assert.equal(res.ok, true);
        assert.deepEqual(res.data, ["gpt-4o", "claude-3-5-sonnet"]);
        assert.deepEqual(calls, [{ method: "queryStats", args: [expectParams("models", { range: { fromDay: "2026-08-24", toDay: "2026-08-30" } })] }]);
    });

    it("kind=requests 转发 listRequestUsage，offset/limit 透传且分页/NULL 字段保真", async () => {
        const calls = installStubRuntime();
        const res = await UsageStats.handleQuery({
            kind: "requests",
            filter: {
                range: { fromDay: "2026-08-24", toDay: "2026-08-30" },
                model: "gpt-4o",
            },
            offset: 50,
            limit: 100,
        });
        assert.equal(res.ok, true);
        if (!res.ok) {
            return;
        }
        assert.deepEqual(res.data, REQUEST_PAGE);
        assert.deepEqual(calls, [
            {
                method: "queryStats",
                args: [expectParams("requests", {
                    range: { fromDay: "2026-08-24", toDay: "2026-08-30" },
                    model: "gpt-4o",
                }, { offset: 50, limit: 100 })],
            },
        ]);
    });

    it("kind=requests 缺省 offset/limit 时 undefined 原样透传（0/50 回落随编排进核心）", async () => {
        const calls = installStubRuntime();
        const res = await UsageStats.handleQuery({
            kind: "requests",
            filter: RANGE_FILTER,
        });
        assert.equal(res.ok, true);
        assert.deepEqual(calls, [
            {
                method: "queryStats",
                args: [expectParams("requests", { range: { fromDay: "2026-08-24", toDay: "2026-08-30" } })],
            },
        ]);
    });

    it("新指标字段显式透传且 null 保真：summary 有值 / bucket 存量 null（T-IP1）", async () => {
        const calls = installStubRuntime();
        const summaryRes = await UsageStats.handleQuery({
            kind: "summary",
            filter: RANGE_FILTER,
        });
        assert.equal(summaryRes.ok, true);
        if (!summaryRes.ok) {
            return;
        }
        const summary = summaryRes.data;
        assert.equal(
            typeof summary === "object" &&
                summary != null &&
                "avgFirstTokenMs" in summary,
            true
        );
        if (
            typeof summary === "object" &&
            summary != null &&
            "avgFirstTokenMs" in summary
        ) {
            assert.equal(summary.avgFirstTokenMs, 850.5);
            assert.equal(summary.avgTokensPerSecond, 42.25);
        }

        const dailyRes = await UsageStats.handleQuery({
            kind: "daily",
            filter: RANGE_FILTER,
        });
        assert.equal(dailyRes.ok, true);
        if (!dailyRes.ok) {
            return;
        }
        assert.ok(Array.isArray(dailyRes.data));
        if (Array.isArray(dailyRes.data)) {
            const [withValues, legacyNull] = dailyRes.data;
            assert.equal(
                typeof withValues === "object" &&
                    withValues != null &&
                    "avgFirstTokenMs" in withValues,
                true
            );
            if (
                typeof withValues === "object" &&
                withValues != null &&
                "avgFirstTokenMs" in withValues
            ) {
                assert.equal(withValues.avgFirstTokenMs, 620);
                assert.equal(withValues.avgTokensPerSecond, 33.5);
            }
            assert.equal(
                typeof legacyNull === "object" &&
                    legacyNull != null &&
                    "avgFirstTokenMs" in legacyNull,
                true
            );
            if (
                typeof legacyNull === "object" &&
                legacyNull != null &&
                "avgFirstTokenMs" in legacyNull
            ) {
                assert.equal(legacyNull.avgFirstTokenMs, null);
                assert.equal(legacyNull.avgTokensPerSecond, null);
            }
        }
        assert.equal(calls.length, 2);
    });

    it("区间校验：fromDay > toDay 沿编排进核心 queryStats，IPC 收 IpcResult error（文案逐字）", async () => {
        // 编排下沉后校验段住核心 queryStats（错误键与 detail 文案原样随迁）：
        // 本用例改用真聚合器过 handler 全链，钉住非法区间沿 IpcResult error 收口。
        installRealQueryStatsRuntime();
        const res = await UsageStats.handleQuery({
            kind: "summary",
            filter: { range: { fromDay: "2026-08-31", toDay: "2026-08-24" } },
        });
        assert.equal(res.ok, false);
        if (res.ok) {
            return;
        }
        assert.equal(res.error.code, "INFRA_UNEXPECTED_ERROR");
        assert.ok(res.error.message.includes("fromDay 不能晚于 toDay"));
    });

    it("区间校验：非法格式与溢出日历日（02-30 / 13 月）沿编排进核心 queryStats，IPC 收 IpcResult error", async () => {
        installRealQueryStatsRuntime();
        const badCases: Array<{
            range: { fromDay: string; toDay: string };
            hint: string;
        }> = [
            { range: { fromDay: "2026/08/24", toDay: "2026-08-30" }, hint: "格式" },
            {
                range: { fromDay: "2026-02-30", toDay: "2026-03-01" },
                hint: "合法日期",
            },
            {
                range: { fromDay: "2026-08-24", toDay: "2026-13-01" },
                hint: "合法日期",
            },
        ];
        for (const { range, hint } of badCases) {
            const res = await UsageStats.handleQuery({
                kind: "summary",
                filter: { range },
            });
            assert.equal(res.ok, false, `区间 ${JSON.stringify(range)} 应被拒绝`);
            if (!res.ok) {
                assert.equal(res.error.code, "INFRA_UNEXPECTED_ERROR");
                assert.ok(res.error.message.includes(hint));
            }
        }
    });

    it("kind=sessionDetail 直转服务层 getSessionUsageDetail：sessionId 透传、DTO 逐字段映射（T-MD3）", async () => {
        const calls = installStubRuntime();
        const res = await UsageStats.handleQuery({
            kind: "sessionDetail",
            // filter 为必填字段：sessionDetail 携带空对象占位（handler 该分支不读）。
            filter: {},
            sessionId: "sess-1",
        });
        assert.equal(res.ok, true);
        if (!res.ok) {
            return;
        }
        // DTO 镜像逐字段映射：deepEqual 同时钉死「无 undefined 字段」
        // （renderer 拿到的对象与 core 返回体结构一致，cache null 透传）。
        assert.deepEqual(res.data, SESSION_DETAIL);
        // 会话详情不经 queryStats（统计聚合只留五 kind）：直转服务层同一编排。
        assert.deepEqual(calls, [
            { method: "getSessionUsageDetail", args: ["sess-1"] },
        ]);
    });

    it("kind=sessionDetail 空态 last null 透传，contextUsage 为启发式估算（cache 列缺失协议出「—」的原料）", async () => {
        const calls = installStubRuntime(undefined, undefined, { last: null, visibleMessageCount: 0, toolUseCount: 0, contextUsage: { tokenCount: 12, contextWindow: null, source: "heuristic" } });
        const res = await UsageStats.handleQuery({
            kind: "sessionDetail",
            filter: {},
            sessionId: "empty",
        });
        assert.equal(res.ok, true);
        if (!res.ok) {
            return;
        }
        assert.deepEqual(res.data, {
            last: null,
            visibleMessageCount: 0,
            toolUseCount: 0,
            contextUsage: { tokenCount: 12, contextWindow: null, source: "heuristic" },
        });
        assert.deepEqual(calls, [
            { method: "getSessionUsageDetail", args: ["empty"] },
        ]);
    });

    it("kind=sessionDetail contextUsage null 透传（核心给不出占用读数时原样到达展示层）", async () => {
        const calls = installStubRuntime(undefined, undefined, { last: null, visibleMessageCount: 0, toolUseCount: 0, contextUsage: null });
        const res = await UsageStats.handleQuery({
            kind: "sessionDetail",
            filter: {},
            sessionId: "no-usage",
        });
        assert.equal(res.ok, true);
        if (!res.ok) {
            return;
        }
        assert.deepEqual(res.data, {
            last: null,
            visibleMessageCount: 0,
            toolUseCount: 0,
            contextUsage: null,
        });
        assert.deepEqual(calls, [
            { method: "getSessionUsageDetail", args: ["no-usage"] },
        ]);
    });

    it("kind=sessionDetail 缺 sessionId 时空串回落进服务层，服务层校验拒绝落入 IpcResult error", async () => {
        // 缺 sessionId 的空串回落住 handler（req.sessionId ?? ""），拒绝行为用真服务
        // 过 handler 全链锁住（校验早退不触仓储，不解析仓储依赖）。
        installRealQueryStatsRuntime();
        const res = await UsageStats.handleQuery({
            kind: "sessionDetail",
            filter: {},
        });
        assert.equal(res.ok, false);
        if (res.ok) {
            return;
        }
        assert.equal(res.error.code, "CHAT_INVALID_ARGUMENT");
    });

    it("core 编排 failed Outcome 时返回 IpcResult error 形态（key 透传 + 码表文案）", async () => {
        // 构造带 domain key 的 AppError（formatIpcError 直接透出 AppError.key）；
        // 文案统一走 messageKey 码表（每个错误码都必须带文案）。
        const chatError = new AppError("CHAT_INVALID_ARGUMENT", {
            detail: "自然日区间不合法",
        });
        const calls = installStubRuntime(chatError);
        const res = await UsageStats.handleQuery({
            kind: "summary",
            filter: RANGE_FILTER,
        });
        assert.deepEqual(res, {
            ok: false,
            error: {
                code: "CHAT_INVALID_ARGUMENT",
                message: coreT({ key: "error.chat.invalid_argument" }),
            },
        });
        assert.equal(calls.length, 1);
    });
});
