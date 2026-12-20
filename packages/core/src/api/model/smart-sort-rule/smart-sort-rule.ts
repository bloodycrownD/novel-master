/**
 * Smart sort rule entity (SQL-backed, flat single table, spec D2).
 *
 * @module domain/model/smart-sort-rule/smart-sort-rule
 */

/**
 * 单条智能排序规则：captureKind 为 smart 时 pattern 必须含 ≥1 捕获组，
 * 全部捕获组可解析为数值时该规则命中并产出序号元组（D6）；fixed_min/
 * fixed_max 档命中即产出固定哨兵元组，忽略捕获组（D13）。
 * `sortOrder` 全表统一重编号（1..N）。
 */
export class SmartSortRule {
    readonly id: number;
    readonly name: string;
    readonly pattern: string;
    readonly flags: string;
    /** 捕获数字档位（D13）：smart 捕获组提取 / fixed_min 哨兵排最前 / fixed_max 沉底。 */
    readonly captureKind: SmartSortCaptureKind;
    readonly description: string | null;
    readonly enabled: boolean;
    /** 由管理器在落库前设置（新建排到末尾）。 */
    sortOrder: number;
    /** 是否内置规则：仅可禁用不可删除。 */
    readonly builtin: boolean;
    readonly createdAtMs: number;
    readonly updatedAtMs: number;

    /** 新建：id 由数据库发，构造时不给；排序号由管理器定，时间取当前。 */
    constructor(name: string, pattern: string, flags?: string, captureKind?: SmartSortCaptureKind, description?: string | null, enabled?: boolean);
    /** 已有的一行。 */
    constructor(id: number, name: string, pattern: string, flags: string, captureKind: SmartSortCaptureKind, description: string | null, enabled: boolean, sortOrder: number, builtin: boolean, createdAtMs: number, updatedAtMs: number);
    constructor(...args:
        | [name: string, pattern: string, flags?: string, captureKind?: SmartSortCaptureKind, description?: string | null, enabled?: boolean]
        | [id: number, name: string, pattern: string, flags: string, captureKind: SmartSortCaptureKind, description: string | null, enabled: boolean, sortOrder: number, builtin: boolean, createdAtMs: number, updatedAtMs: number]) {
        if (args.length === 11) {
            [this.id, this.name, this.pattern, this.flags, this.captureKind, this.description, this.enabled, this.sortOrder, this.builtin, this.createdAtMs, this.updatedAtMs] = args;
            return;
        }
        const now = Date.now();
        this.id = 0;
        this.name = args[0];
        this.pattern = args[1];
        this.flags = args[2] ?? "";
        this.captureKind = args[3] ?? "smart";
        this.description = args[4] ?? null;
        this.enabled = args[5] ?? true;
        this.sortOrder = 0;
        this.builtin = false;
        this.createdAtMs = now;
        this.updatedAtMs = now;
    }
}

/**
 * 捕获数字三档（D13）：smart = 捕获组→数字转换管道（现状）；fixed_min =
 * 命中即哨兵元组 (-Infinity,) 排一切序号前（序章/楔子类）；fixed_max =
 * 命中即哨兵元组 (+Infinity,) 沉底（终章/番外类）。哨兵 ±∞ 只存在于
 * 内存比较，不落库不进 IPC 序列化（存储层只有枚举字符串）。
 */
export type SmartSortCaptureKind = "smart" | "fixed_min" | "fixed_max";

/** 全部合法 captureKind 值（DDL CHECK / CLI 校验 / GUI 选项共用单源）。 */
export const SMART_SORT_CAPTURE_KINDS: readonly SmartSortCaptureKind[] = ["smart", "fixed_min", "fixed_max"];

/** 查询条件：字段都可省略，传了才作为 WHERE 条件。 */
export interface SmartSortRuleQueryParams {
    readonly id?: number;
    readonly ids?: readonly number[];
    readonly enabled?: boolean;
    readonly builtin?: boolean;
}

/** 新建规则的入参：未传的字段由模型构造给缺省值。 */
export interface CreateSmartSortRuleInput {
    readonly name: string;
    readonly pattern: string;
    readonly flags?: string;
    readonly captureKind?: SmartSortCaptureKind;
    readonly description?: string | null;
    readonly enabled?: boolean;
}

/** 更新规则时可改的字段（全部可选）。 */
export interface UpdateSmartSortRuleInput {
    readonly name?: string;
    readonly pattern?: string;
    readonly flags?: string;
    readonly captureKind?: SmartSortCaptureKind;
    readonly description?: string | null;
    readonly enabled?: boolean;
}

/** 改规则：ids 指明改哪些行，其余列只有传了才改。 */
export interface SmartSortRuleUpdateParams extends UpdateSmartSortRuleInput {
    readonly ids: readonly number[];
    readonly updatedAtMs?: number;
}

/** 删除指定规则。 */
export interface SmartSortRuleDeleteParams {
    readonly ids: readonly number[];
}
