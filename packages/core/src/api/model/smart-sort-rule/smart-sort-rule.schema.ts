/**
 * Zod schemas for smart sort rule write payloads (Service/CLI inputs)——写入载荷
 * 的数据契约层（schema 常量与入参类型）；Result 化校验逻辑住
 * internal/domain/model/smart-sort-rule/smart-sort-rule.schema。
 */

import { z } from "zod";
import { SMART_SORT_CAPTURE_KINDS, type SmartSortCaptureKind } from "./smart-sort-rule.js";

/**
 * captureKind 三档枚举（D13）：值域单源 SMART_SORT_CAPTURE_KINDS。
 * fixed 档不禁止捕获组共存（语义：固定元组优先、捕获组被忽略）。
 */
const captureKindSchema = z.enum(SMART_SORT_CAPTURE_KINDS as [SmartSortCaptureKind, ...SmartSortCaptureKind[]]);

/**
 * flags 字段共享校验：仅 g/i/m/s/u/y 字符、不重复（与表 CHECK
 * `flags NOT GLOB '*[^gimsuy]*'` 口径一致，重复约束超出 SQL 能力、由应用层守）。
 */
const flagsCharsSchema = z.string().regex(/^[gimsuy]*$/, "flags may only contain characters g/i/m/s/u/y");
export const flagsSchema = flagsCharsSchema.refine((s) => new Set(s).size === s.length, { message: "flags must not repeat characters" });

/** Create payload: name/pattern 必填，flags 缺省 ''，description 可选。 */
export const createSmartSortRuleSchema = z.object({ name: z.string().min(1), pattern: z.string().min(1), flags: z.string().optional(), captureKind: captureKindSchema.optional(), description: z.string().nullable().optional(), enabled: z.boolean().optional() }).strict();

export type CreateSmartSortRuleInput = z.infer<typeof createSmartSortRuleSchema>;

/** Partial patch for rule updates (all fields optional). */
export const updateSmartSortRuleSchema = z.object({ name: z.string().min(1).optional(), pattern: z.string().min(1).optional(), flags: z.string().optional(), captureKind: captureKindSchema.optional(), description: z.string().nullable().optional(), enabled: z.boolean().optional() }).strict();

export type UpdateSmartSortRuleInput = z.infer<typeof updateSmartSortRuleSchema>;
