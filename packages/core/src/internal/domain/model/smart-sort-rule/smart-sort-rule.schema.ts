/**
 * smart sort rule 写入载荷的 Result 化校验（Service/CLI 输入）。
 *
 * 校验失败走 `Result`（key `SMART_SORT_RULE_INVALID_ARGUMENT`），本模块不抛；
 * 调用方（service）在边界按 `if (!r.ok) throw r.error` 解包。
 * zod schema 常量与入参类型（数据契约）住 api/model/smart-sort-rule/smart-sort-rule.schema。
 *
 * @module domain/model/smart-sort-rule/smart-sort-rule.schema
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { SmartSortCaptureKind } from "@/api/model/smart-sort-rule/smart-sort-rule.js";
import {
    createSmartSortRuleSchema,
    flagsSchema,
    updateSmartSortRuleSchema,
    type UpdateSmartSortRuleInput,
} from "@/api/model/smart-sort-rule/smart-sort-rule.schema.js";

/** 本模块的领域失败：写入载荷或 flags 不合法。 */
type SmartSortRuleInputError = AppError<"SMART_SORT_RULE_INVALID_ARGUMENT">;

/** create 解析结果（flags 已缺省 ''，description 已归一 string | null）。 */
interface CreateSmartSortRuleFields {
    readonly name: string;
    readonly pattern: string;
    readonly flags: string;
    readonly captureKind: SmartSortCaptureKind;
    readonly description: string | null;
    readonly enabled: boolean;
}

export const SmartSortRuleSchema = {
    /**
   * flags 合法性纯谓词（C-4 单源）：仅 g/i/m/s/u/y 字符、不重复，非 throw。
   * schema 校验（{@link SmartSortRuleSchema.assertFlagsValid}）与 logic 层（parse-pattern-input
   * 等）共用本谓词，勿另写平行实现。
   */
    isFlagsValid(flags: string): boolean {
        return flagsSchema.safeParse(flags).success;
    },

    /**
   * flags 合法性单源校验（C-1：schema 层与 logic 层共用，勿另写平行实现）。
   *
   * @param flags - 待检 flags 字符串
   * @param detail - 错误 details（如 { ruleId }），缺省不携带
   * @returns 合法时 Ok；否则 Err INVALID_ARGUMENT（非 gimsuy 字符或重复）
   */
    assertFlagsValid(flags: string, detail?: { ruleId?: string }): Result<void, SmartSortRuleInputError> {
        if (SmartSortRuleSchema.isFlagsValid(flags)) {
            return Result.ok(undefined);
        }
        // 冷路径（仅非法 flags 触发）：判定已由 isFlagsValid 单源给出，此处
        // 重跑一次 safeParse 仅为取 zod issue 文案（保持既有错误消息不变）。
        const checked = flagsSchema.safeParse(flags);
        const issue = checked.success ? undefined : checked.error.issues[0]?.message;
        return Result.err(new AppError("SMART_SORT_RULE_INVALID_ARGUMENT", { detail: `Invalid flags '${flags}': ${issue ?? "invalid"}`, ...detail }));
    },

    /**
     * Parses create payload; applies flags default + syntax check (Err on bad flags/schema).
     * nm-style: keep-public — 创建入参判据（schema safeParse + flags 语法闸 + captureKind/enabled 缺省填充）由本方法承载；唯一生产调用方 api/service/smart-sort-rule 的 create 通道只消费判过形的字段。
     */
    parseCreateInput(raw: unknown): Result<CreateSmartSortRuleFields, SmartSortRuleInputError> {
        const parsed = createSmartSortRuleSchema.safeParse(raw);
        if (!parsed.success) {
            return Result.err(new AppError("SMART_SORT_RULE_INVALID_ARGUMENT", { detail: parsed.error.message, issues: parsed.error.issues }));
        }
        const flags = parsed.data.flags ?? "";
        const flagsValid = SmartSortRuleSchema.assertFlagsValid(flags);
        if (!flagsValid.ok) {
            return Result.err(flagsValid.error);
        }
        return Result.ok({
            name: parsed.data.name,
            pattern: parsed.data.pattern,
            flags,
            captureKind: parsed.data.captureKind ?? "smart",
            description: parsed.data.description ?? null,
            enabled: parsed.data.enabled ?? true,
        });
    },

    /**
     * Parses update payload; validates flags syntax when present (Err on bad flags/schema).
     * nm-style: keep-public — 更新入参判据（schema safeParse + flags 在场才验语法）由本方法承载，与 parseCreateInput 成对；唯一生产调用方 api/service/smart-sort-rule 的 update 通道只消费判过形的字段。
     */
    parseUpdateInput(raw: unknown): Result<UpdateSmartSortRuleInput, SmartSortRuleInputError> {
        const parsed = updateSmartSortRuleSchema.safeParse(raw);
        if (!parsed.success) {
            return Result.err(new AppError("SMART_SORT_RULE_INVALID_ARGUMENT", { detail: parsed.error.message, issues: parsed.error.issues }));
        }
        if (parsed.data.flags !== undefined) {
            const flagsValid = SmartSortRuleSchema.assertFlagsValid(parsed.data.flags);
            if (!flagsValid.ok) {
                return Result.err(flagsValid.error);
            }
        }
        return Result.ok(parsed.data);
    },
} as const;
