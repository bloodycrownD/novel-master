/**
 * 数据统计页视图契约：页签与时间范围种类、筛选值形状、分页 / 空态 / 哨兵常量
 * （screens/C-4 拆分自 `logic/usage-stats/format.ts` 的类型与纯数据面；函数面仍住 logic）。
 *
 * - 时间范围为自然日闭区间 {fromDay, toDay}（本地日期字符串），「今天 /
 *   近 7 天 / 近 30 天」由应用层算出具体日期后传 core，跨度不设上限；
 * - 模型筛选选项哨兵沿用 unlogged 命名，语义为「未记录服务商」——
 *   provider_id IS NULL 的合并行（模型在不在配置集均归此，筛选只传
 *   providerId: null、不筛 model）；每个服务商另有「{服务商} · 其他模型」
 *   归并项，筛该服务商下不在配置集的模型行（filter.model = null 由 core 侧解释）。
 */

/** 时间范围筛选种类；custom 需经 MonthRangePickerSheet 选定区间。 */
export type RangeKind = 'today' | 'last7' | 'last30' | 'custom';

/** 页面主结构页签：汇总（指标卡 + 服务商×模型饼图）/ 图表（按天图表钻取）/ 流水（请求分页）。 */
export type PageTab = 'summary' | 'detail' | 'requests';

export const MODEL_OPTION_ALL = '__all__';
export const MODEL_OPTION_UNLOGGED = '__unlogged__';

/** 服务商「其他模型」选项的组合键后缀（与 `ModelKey.providerModel` 拼成选项 id）。 */
export const MODEL_OTHER_KEY = '__other__';

/** 汇总卡空态文案：统计自本版本才开始积累，统一显示横杠（简洁，不占版面）。 */
export const SUMMARY_EMPTY_TEXT = '—';

/** 流水页请求级分页页大小（主屏与 RequestsTab 共用，单一来源防两端分页窗口漂移）。 */
export const REQUESTS_PAGE_SIZE = 10;

/** 服务商×模型筛选项（数据统计维度，配置侧生成）。 */
export interface ProviderModelOption {
    readonly providerId: string;
    readonly providerLabel: string;
    readonly model: string;
}

/**
 * 服务商×模型筛选值：`undefined` = 全部；对象 = 具体筛选目标（三形态）：
 * - `{providerId: P, model: M}`：具体 provider×model 组合；
 * - `{providerId: null, model: undefined}`：未记录服务商——
 *   `provider_id IS NULL` 的合并行，模型在不在配置集均归此
 *   （model 不筛，SQL 只留 provider_id IS NULL）；
 * - `{providerId: P, model: null}`：{P} · 其他模型——该服务商下
 *   `model_name IS NULL` 或不在已保存模型集合内的历史行。
 */
export type ProviderModelFilterValue = {providerId: string; model: string} | {providerId: string; model: null} | {providerId: null; model: undefined} | undefined;
