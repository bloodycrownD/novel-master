/**
 * 数据统计页纯函数（screens/C-4 拆分自主文件）；页签 / 时间范围 / 筛选值的类型
 * 与哨兵常量住 `model/usage-stats/usage-stats-view`，本文件只留函数面。
 *
 * - 命中率 = cacheReadTokens / billedInputTokens，展示层计算；
 *   分母为 0（无 cache 数据）返回 null，展示「—」而非 0%。
 */
import type {UsageStatsRange} from '@novel-master/core/service/chat';
import {DateTime, TokenFormat} from '@novel-master/core/common';
import {ModelKey} from '@/lib/logic/providers/model-key';
import {MODEL_OPTION_UNLOGGED, MODEL_OTHER_KEY} from '@/lib/model/usage-stats/usage-stats-view';
import type {ProviderModelFilterValue, RangeKind} from '@/lib/model/usage-stats/usage-stats-view';

export const UsageStats = {
    /** 日历日偏移的本地日 key：`new Date(y, m, d + offset)` 日历推进（DST 安全），
   * 不用固定毫秒加法（23/25 小时日会偏 1 小时）。 */
    localDayKeyOffset: (base: Date, offsetDays: number): string => {
        return DateTime.localDayKey(DateTime.addLocalDays(base, offsetDays));
    },

    /** 命中率（0-1），分母无 cache 数据时返回 null（展示「—」）。 */
    hitRate: (cacheRead: number, billed: number): number | null => {
        if (billed <= 0) {
            return null;
        }
        return cacheRead / billed;
    },

    /** 校验自定义区间日期顺序（from ≤ to；跨度不设上限）。MonthRangePickerSheet
   * 点选自动排序，正常路径恒满足；此校验仅作确认回调的兑底护栏。 */
    isCustomRangeValid: (from: Date, to: Date): boolean => {
        return from.getTime() <= to.getTime();
    },

    /**
   * RangeKind → 自然日闭区间 {fromDay, toDay}（应用层时间语义，core 只认日期）：
   * - today = {D, D}；last7 = {D-6, D}（含今天共 7 桶）；last30 = {D-29, D}；
   * - custom 由 MonthRangePickerSheet 结果产日期字符串；
   * - custom 未选定日期时兑底回退近 7 天（切换到 custom 必经 sheet 确认，
   *   此分支仅为类型完备，正常不可达）。日偏移均走日历加法（DST 安全）。
   */
    resolveRangeDays: (kind: RangeKind, customFrom: Date | null, customTo: Date | null): UsageStatsRange => {
        const now = new Date();
        const today = DateTime.localDayKey(now.getTime());
        if (kind === 'today') {
            return {fromDay: today, toDay: today};
        }
        if (kind === 'last30') {
            return {fromDay: UsageStats.localDayKeyOffset(now, -29), toDay: today};
        }
        if (kind === 'custom' && customFrom != null && customTo != null) {
            return {
                fromDay: DateTime.localDayKey(customFrom.getTime()),
                toDay: DateTime.localDayKey(customTo.getTime()),
            };
        }
        return {fromDay: UsageStats.localDayKeyOffset(now, -6), toDay: today};
    },

    formatHitRate: (rate: number | null): string => {
        return rate == null ? '—' : `${Math.round(rate * 100)}%`;
    },

    /** 平均 token 速率展示：`x.x tok/s`（与桌面端统计页单位一致，用户拍板 2026-09-28）；无数据时返回调用方传入的空态文案。 */
    formatTokensPerSecond: (v: number | null, emptyText: string): string => {
        if (v == null) {
            return emptyText;
        }
        return `${v >= 100 ? Math.round(v) : v.toFixed(1)} tok/s`;
    },

    /** 平均首字延迟展示：数值分支复用 core 的 `TokenFormat.durationMs`（秒级 `x.x s` / 毫秒级 `xxx ms`）；无数据时返回调用方传入的空态文案。 */
    formatFirstTokenMs: (ms: number | null, emptyText: string): string => {
        return ms == null ? emptyText : TokenFormat.durationMs(ms);
    },

    /**
   * 筛选值（非 undefined 形态）对应的选项 id，与 StatsFilterBar 的选项
   * 生成规则一致：未记录服务商 → unlogged 哨兵；服务商其他模型 →
   * `{providerId}::__other__`；具体组合 → `ModelKey.providerModel`。
   */
    providerModelFilterOptionKey: (value: Exclude<ProviderModelFilterValue, undefined>): string => {
        if (value.providerId === null) {
            return MODEL_OPTION_UNLOGGED;
        }
        return ModelKey.providerModel(value.providerId, value.model ?? MODEL_OTHER_KEY);
    },
} as const;
