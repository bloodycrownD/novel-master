/**
 * Usage stats IPC handler — 单 channel 按 kind 分派：统计页五 kind 转核心
 * `UsageStatsService.queryStats`（scope 创建、`ABORT_KEY.usageStats(runId)`
 * 登记、range 区间校验与检查点编排全住核心），会话详情 `kind:"sessionDetail"`
 * 直转服务层 `getSessionUsageDetail`（与 mobile 弹窗同一编排；请求形态不变，
 * 请求不带 runId、核心本就不登记）。core 返回体在此显式映射为 shared DTO
 * （renderer 侧不 import core）；modelBreakdown 的 provider×model 复合行
 * 原样透传（不按 modelName 归并——饼图以复合维度展示）。
 */
import type { UsageStatsBucket, UsageStatsFilter, UsageStatsModelRow, UsageStatsRequestPage, UsageStatsSummary } from "@novel-master/core/service/chat";

import type { IpcResult, SessionUsageDetailDto, UsageStatsBucketDto, UsageStatsQueryRequest, UsageStatsQueryResponse } from "../../../../shared/ipc-types.js";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import { FormatIpcError } from "../format-ipc-error.js";
import { IpcResults } from "../ipc-result.js";
import { RunScope } from "../run-scope.js";
import { Completed, type Outcome } from "@novel-master/core/common";

/** queryStats completed 的五 kind 核心返回体联合（core-chat 落地 queryStats 时随 port 定型）。 */
type StatsQueryData = UsageStatsSummary | UsageStatsBucket[] | UsageStatsModelRow[] | string[] | UsageStatsRequestPage;

/** 统计页五 kind（会话详情不经 queryStats，分派在 handleQuery 里先行）。 */
type StatsQueryKind = Exclude<UsageStatsQueryRequest["kind"], "sessionDetail">;

export const UsageStats = {
    toBucketDto(bucket: UsageStatsBucket): UsageStatsBucketDto {
        return {
            bucketStartMs: bucket.bucketStartMs,
            calls: bucket.calls,
            promptTokens: bucket.promptTokens,
            completionTokens: bucket.completionTokens,
            cacheReadTokens: bucket.cacheReadTokens,
            cacheCreationTokens: bucket.cacheCreationTokens,
            billedInputTokens: bucket.billedInputTokens,
            avgFirstTokenMs: bucket.avgFirstTokenMs,
            avgTokensPerSecond: bucket.avgTokensPerSecond,
        };
    },

    /** runId 缺省时核心只建 scope + deadline、不登记（既有语义）；timeout 120s 为桌面现值逐字。 */
    async handleQuery(req: UsageStatsQueryRequest): Promise<IpcResult<UsageStatsQueryResponse>> {
        const built = await DesktopRuntimeSingleton.get();
        // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
        if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
        const rt = built.value;
        // 会话详情不经统计聚合（queryStats 只留统计页五 kind）：请求形态不变，
        // 取数直转服务层 getSessionUsageDetail——与 mobile 弹窗同一编排、同一条空会话契约。
        if (req.kind === "sessionDetail") {
            const found = await rt.usageStats.getSessionUsageDetail(req.sessionId ?? "");
            // nm-style: keep-branch — 错误原样交还的提前返回（tmp-rule 3.6 例外形态）；IpcResults.err(FormatIpcError(...)) 是 IPC 边界的错误转码，与同函数 !built.ok 同款。
            if (!found.ok) return IpcResults.err(FormatIpcError.format(found.error));
            const detail = found.value;
            // DTO 镜像逐字段映射：deepEqual 同时钉死「无 undefined 字段」。
            // last 空态 null 透传，cache 列 nullable 语义与 core 一致——缺失协议列 null
            // 保真到展示层「—」。contextUsage 与指标条读数同源（core SessionUsageManager
            // 同一次计算），弹窗占用行直接渲染本字段。
            const detailDto: SessionUsageDetailDto = {
                last:
                    detail.last == null
                        ? null
                        : {
                                seq: detail.last.seq,
                                modelName: detail.last.modelName,
                                provider: detail.last.provider,
                                promptTokens: detail.last.promptTokens,
                                completionTokens: detail.last.completionTokens,
                                cacheReadTokens: detail.last.cacheReadTokens,
                                cacheCreationTokens: detail.last.cacheCreationTokens,
                                atMs: detail.last.atMs,
                            },
                visibleMessageCount: detail.visibleMessageCount,
                toolUseCount: detail.toolUseCount,
                contextUsage:
                    detail.contextUsage == null
                        ? null
                        : {
                                tokenCount: detail.contextUsage.tokenCount,
                                contextWindow: detail.contextUsage.contextWindow,
                                source: detail.contextUsage.source,
                            },
            };
            return { ok: true, data: detailDto };
        }
        const kind: StatsQueryKind = req.kind;
        // DTO 与 core 类型结构等效，此处显式转换以守住类型边界（model 三态原样保留；range 可选透传）。
        const filter: UsageStatsFilter = {
            ...(req.filter.range != null ? { range: { fromDay: req.filter.range.fromDay, toDay: req.filter.range.toDay } } : {}),
            ...(req.filter.model !== undefined ? { model: req.filter.model } : {}),
        };
        // cancel 现值逐字（spec §二取消定案）：{timeoutMs: 120_000}；scope 登记、
        // range 区间校验（规则校验，错误键与 detail 文案原样）与五 kind 检查点编排住核心 queryStats。
        return RunScope.abortable(async (): Promise<Outcome<UsageStatsQueryResponse>> => {
            const outcome = await rt.usageStats.queryStats({ kind, filter, dayLocalDate: req.dayLocalDate, offset: req.offset, limit: req.limit, runId: req.runId, timeoutMs: 120_000 });
            if (outcome.kind !== "completed") return outcome;
            const data = outcome.value as StatsQueryData;
            // 核心 queryStats 返回体 → shared DTO 显式映射（kind ↔ data 配对由核心 queryStats 的同一 switch 保证）。
            switch (kind) {
                case "summary": {
                    const s = data as UsageStatsSummary;
                    return new Completed({
                        calls: s.calls,
                        promptTokens: s.promptTokens,
                        completionTokens: s.completionTokens,
                        totalTokens: s.totalTokens,
                        cacheReadTokens: s.cacheReadTokens,
                        cacheCreationTokens: s.cacheCreationTokens,
                        billedInputTokens: s.billedInputTokens,
                        avgFirstTokenMs: s.avgFirstTokenMs,
                        avgTokensPerSecond: s.avgTokensPerSecond,
                    } satisfies UsageStatsQueryResponse);
                }
                case "daily":
                case "hourly":
                    return new Completed((data as UsageStatsBucket[]).map(UsageStats.toBucketDto) satisfies UsageStatsQueryResponse);
                case "modelBreakdown": {
                    // provider×model 复合行原样透传（行结构与 DTO 同构，显式逐字段映射守住类型边界）。
                    // 不按 modelName 归并：饼图需要 provider×model 复合维度，同名模型多服务商保持多行，
                    // 保持 core 返回的首现顺序（renderer 侧自行按 totalTokens 重排）。
                    return new Completed((data as UsageStatsModelRow[]).map((row) => ({
                        providerId: row.providerId,
                        modelName: row.modelName,
                        calls: row.calls,
                        promptTokens: row.promptTokens,
                        completionTokens: row.completionTokens,
                        totalTokens: row.totalTokens,
                        cacheReadTokens: row.cacheReadTokens,
                        billedInputTokens: row.billedInputTokens,
                    })) satisfies UsageStatsQueryResponse);
                }
                case "models":
                    return new Completed(data as string[] satisfies UsageStatsQueryResponse);
                case "requests": {
                    return new Completed({
                        // 分页/NULL 字段保真透传（存量 NULL 行 null 保真到展示层「—」）。
                        rows: (data as UsageStatsRequestPage).rows.map((row) => ({
                            createdAtMs: row.createdAtMs,
                            modelName: row.modelName,
                            promptTokens: row.promptTokens,
                            completionTokens: row.completionTokens,
                            totalTokens: row.totalTokens,
                            cacheReadTokens: row.cacheReadTokens,
                            cacheCreationTokens: row.cacheCreationTokens,
                            firstTokenMs: row.firstTokenMs,
                            durationMs: row.durationMs,
                        })),
                        total: (data as UsageStatsRequestPage).total,
                    } satisfies UsageStatsQueryResponse);
                }
            }
        });
    },
} as const;
