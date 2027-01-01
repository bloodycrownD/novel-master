/**
 * 条目规则的编解码零件：规则以 JSON 原文存在条目的 rule_json 上，这里负责原文与规则对象之间的转换和校验。
 *
 * 存储形状：目录 `{ enabled, sort: { field, order }, take: { head, tail }, fill }`，文件 `{ inclusion }`。
 * 默认值不落库——没设过规则（原文为空）读出来就是默认规则。只读认识的字段，其余键忽略。
 *
 * @module domain/component/vfs/vfs-rule-codec
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Guards } from "@/api/common/util/guards.js";
import { Json } from "@/api/common/util/json.js";
import { DEFAULT_WORKPLACE_DIR_RULE } from "@/api/model/workplace/default-dir-rule.js";
import type { VfsEntryKind, VfsEntryRule } from "@/api/model/vfs/vfs-entry-meta.js";
import type { FillPolicy, InclusionMode, SortField, SortOrder } from "@/api/model/workplace/workplace.js";

const SORT_FIELDS: readonly SortField[] = ["name", "created", "updated", "smart"];
const SORT_ORDERS: readonly SortOrder[] = ["asc", "desc"];
const FILL_POLICIES: readonly FillPolicy[] = ["hidden", "filename", "header", "full"];
const INCLUSION_MODES: readonly InclusionMode[] = ["auto", "show", "hide"];

/** 字符串枚举判定（收窄到候选联合）。 */
function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
    return typeof value === "string" && (allowed as readonly string[]).includes(value);
}

/** 候选值列表拼成错误文案里的期望形态。 */
function expectedValues<T extends string>(allowed: readonly T[]): string {
    return allowed.map((item) => JSON.stringify(item)).join(" | ");
}

/** 非负整数判定。 */
function isNonNegativeInteger(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export const VfsRuleCodec = {
    /** 这个种类的条目在没设过规则时的规则。 */
    defaultRule(kind: VfsEntryKind): VfsEntryRule {
        if (kind === "file") {
            return { kind, inclusionMode: "auto" };
        }
        return { kind, enabled: true, sortField: DEFAULT_WORKPLACE_DIR_RULE.sortField, sortOrder: DEFAULT_WORKPLACE_DIR_RULE.sortOrder, headCount: DEFAULT_WORKPLACE_DIR_RULE.headCount, tailCount: DEFAULT_WORKPLACE_DIR_RULE.tailCount, fillPolicy: DEFAULT_WORKPLACE_DIR_RULE.fillPolicy };
    },

    /** 规则原文读成规则对象；原文为空是默认规则，不是合法 JSON 返回 VFS_CONTENT_CORRUPT，结构不对返回解码错误。 */
    parse(kind: VfsEntryKind, ruleJson: string | null): Result<VfsEntryRule, AppError> {
        if (ruleJson != null) {
            const raw = Json.parseText(ruleJson).mapErr((cause) => new AppError("VFS_CONTENT_CORRUPT", { detail: "entry rule is not valid json", ...{ cause } }));
            if (!raw.ok) {
                return Result.err(raw.error);
            }
            if (kind === "directory") {
                const doc = raw.value;
                if (!Guards.isRecord(doc)) {
                    return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `expected object`}));
                }
                if (typeof doc.enabled !== "boolean") {
                    return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `enabled: expected boolean`}));
                }
                if (!Guards.isRecord(doc.sort)) {
                    return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `sort: expected object`}));
                }
                if (!isOneOf(doc.sort.field, SORT_FIELDS)) {
                    return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `sort.field: expected ${expectedValues(SORT_FIELDS)}`}));
                }
                if (!isOneOf(doc.sort.order, SORT_ORDERS)) {
                    return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `sort.order: expected ${expectedValues(SORT_ORDERS)}`}));
                }
                if (!Guards.isRecord(doc.take)) {
                    return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `take: expected object`}));
                }
                if (!isNonNegativeInteger(doc.take.head)) {
                    return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `take.head: expected non-negative integer`}));
                }
                if (!isNonNegativeInteger(doc.take.tail)) {
                    return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `take.tail: expected non-negative integer`}));
                }
                if (!isOneOf(doc.fill, FILL_POLICIES)) {
                    return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `fill: expected ${expectedValues(FILL_POLICIES)}`}));
                }
                return Result.ok({ kind, enabled: doc.enabled, sortField: doc.sort.field, sortOrder: doc.sort.order, headCount: doc.take.head, tailCount: doc.take.tail, fillPolicy: doc.fill });
            }
            const doc = raw.value;
            if (!Guards.isRecord(doc)) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `expected object`}));
            }
            if (!isOneOf(doc.inclusion, INCLUSION_MODES)) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `inclusion: expected ${expectedValues(INCLUSION_MODES)}`}));
            }
            return Result.ok({ kind, inclusionMode: doc.inclusion });
        }
        return Result.ok(VfsRuleCodec.defaultRule(kind));
    },

    /** 是不是这个种类的默认规则：是的话不必落库。 */
    isDefault(rule: VfsEntryRule): boolean {
        return JSON.stringify(rule) === JSON.stringify(VfsRuleCodec.defaultRule(rule.kind));
    },

    serialize(rule: VfsEntryRule): string {
        if (rule.kind === "file") {
            return JSON.stringify({ inclusion: rule.inclusionMode });
        }
        return JSON.stringify({ enabled: rule.enabled, sort: { field: rule.sortField, order: rule.sortOrder }, take: { head: rule.headCount, tail: rule.tailCount }, fill: rule.fillPolicy });
    },
};
