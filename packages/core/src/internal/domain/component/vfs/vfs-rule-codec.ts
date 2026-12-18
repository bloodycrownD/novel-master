/**
 * 条目规则的编解码零件：规则以 JSON 原文存在条目的 rule_json 上，这里负责原文与规则对象之间的转换和校验。
 *
 * 存储形状：目录 `{ enabled, sort: { field, order }, take: { head, tail }, fill }`，文件 `{ inclusion }`。
 * 默认值不落库——没设过规则（原文为空）读出来就是默认规则。
 *
 * @module domain/component/vfs/vfs-rule-codec
 */

import {z} from "zod";
import {AppError} from "@/api/common/errors/app-error.js";
import {Result} from "@/api/common/errors/result.js";
import {Json} from "@/api/common/util/json.js";
import {SerializationDecode} from "@/api/common/serialization/serialization-decode.js";
import {DEFAULT_WORKPLACE_DIR_RULE} from "@/api/model/workplace/default-dir-rule.js";
import type {VfsEntryKind, VfsEntryRule} from "@/api/model/vfs/vfs-entry-meta.js";

const directoryRuleSchema = z.object({
    enabled: z.boolean(),
    sort: z.object({field: z.enum(["name", "created", "updated", "smart"]), order: z.enum(["asc", "desc"])}).strict(),
    take: z.object({head: z.number().int().nonnegative(), tail: z.number().int().nonnegative()}).strict(),
    fill: z.enum(["hidden", "filename", "header", "full"]),
}).strict();
const fileRuleSchema = z.object({inclusion: z.enum(["auto", "show", "hide"])}).strict();

export const VfsRuleCodec = {
    /** 这个种类的条目在没设过规则时的规则。 */
    defaultRule(kind: VfsEntryKind): VfsEntryRule {
        if (kind === "file") {
            return {kind, inclusionMode: "auto"};
        }
        return {kind, enabled: true, sortField: DEFAULT_WORKPLACE_DIR_RULE.sortField, sortOrder: DEFAULT_WORKPLACE_DIR_RULE.sortOrder, headCount: DEFAULT_WORKPLACE_DIR_RULE.headCount, tailCount: DEFAULT_WORKPLACE_DIR_RULE.tailCount, fillPolicy: DEFAULT_WORKPLACE_DIR_RULE.fillPolicy};
    },

    /** 规则原文读成规则对象；原文为空是默认规则，不是合法 JSON 或结构不对返回 VFS_CONTENT_CORRUPT。 */
    parse(kind: VfsEntryKind, ruleJson: string | null): Result<VfsEntryRule, AppError> {
        if (ruleJson != null) {
            const raw = Json.parseText(ruleJson).mapErr((cause) => new AppError("VFS_CONTENT_CORRUPT", { detail: "entry rule is not valid json", ...{ cause } }));
            if (!raw.ok) {
                return Result.err(raw.error);
            }
            if (kind === "directory") {
                const decoded = SerializationDecode.decode(raw.value, directoryRuleSchema);
                if (!decoded.ok) {
                    return Result.err(decoded.error);
                }
                const stored = decoded.value;
                return Result.ok({kind, enabled: stored.enabled, sortField: stored.sort.field, sortOrder: stored.sort.order, headCount: stored.take.head, tailCount: stored.take.tail, fillPolicy: stored.fill});
            }
            const decoded = SerializationDecode.decode(raw.value, fileRuleSchema);
            if (!decoded.ok) {
                return Result.err(decoded.error);
            }
            return Result.ok({kind, inclusionMode: decoded.value.inclusion});
        }
        return Result.ok(VfsRuleCodec.defaultRule(kind));
    },

    /** 是不是这个种类的默认规则：是的话不必落库。 */
    isDefault(rule: VfsEntryRule): boolean {
        return JSON.stringify(rule) === JSON.stringify(VfsRuleCodec.defaultRule(rule.kind));
    },

    serialize(rule: VfsEntryRule): string {
        if (rule.kind === "file") {
            return JSON.stringify({inclusion: rule.inclusionMode});
        }
        return JSON.stringify({enabled: rule.enabled, sort: {field: rule.sortField, order: rule.sortOrder}, take: {head: rule.headCount, tail: rule.tailCount}, fill: rule.fillPolicy});
    },
};
