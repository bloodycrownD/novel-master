/**
 * Smart sort rule YAML bundle document: single source shared by CLI /
 * desktop / mobile import-export (spec D10).
 *
 * The document is the exchange unit (`schemaVersion` + ordered `rules` list);
 * text (de)serialization stays with the callers via
 * `@/infra/serialization` `parseText`/`stringifyText`.
 *
 * v2 (fix ④): rule field `example` renamed to `description`. Decoding keeps
 * accepting v1 documents carrying `example` — the loader maps the legacy
 * field onto `description` before validation, so old exports keep importing.
 * captureKind (D13) joins v2 as an optional field defaulting to `smart` —
 * pre-D13 v2 exports keep importing without bumping the schema version.
 *
 * @module domain/model/smart-sort-rule/smart-sort-rule-io
 */

import { z } from "zod";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { SerializationDecode } from "@/api/common/serialization/decode.js";
import { SMART_SORT_CAPTURE_KINDS, type SmartSortCaptureKind, type SmartSortRule } from "@/api/model/smart-sort-rule/smart-sort-rule.js";

/** Current bundle document schema version. */
export const SMART_SORT_RULE_BUNDLE_SCHEMA_VERSION = 2;

/** captureKind 三档枚举（D13）：值域单源 SMART_SORT_CAPTURE_KINDS。 */
const captureKindSchema = z.enum(SMART_SORT_CAPTURE_KINDS as [SmartSortCaptureKind, ...SmartSortCaptureKind[]]);

/** Bundle 内单条规则（description 缺省 null；captureKind 缺省 smart，D13；sortOrder 即导出时的优先级顺序）。 */
const bundleRuleSchema = z.object({ ruleId: z.string().min(1), name: z.string().min(1), pattern: z.string().min(1), flags: z.string(), captureKind: captureKindSchema.optional(), description: z.string().nullable().optional(), enabled: z.boolean(), sortOrder: z.number().int().nonnegative() }).strict();

/** Root bundle document（替换式导入导出，spec D10）。 */
export const smartSortRuleBundleDocumentSchema = z.object({ schemaVersion: z.literal(SMART_SORT_RULE_BUNDLE_SCHEMA_VERSION), rules: z.array(bundleRuleSchema) }).strict();

export type SmartSortRuleBundleDocument = z.infer<typeof smartSortRuleBundleDocumentSchema>;

export const SmartSortRuleIo = {
    /**
     * Domain rules → bundle document（全量、按 sortOrder；description null 省略）。
     * nm-style: keep-public — D10 bundle 交换单元的 encode 半边（schemaVersion + 有序 rules 的 wire 形状单源，CLI/desktop/mobile 三端导入导出共用）；唯一生产调用方 api/service/smart-sort-rule 的导出通道只消费文档。
     */
    encodeBundle(rules: readonly SmartSortRule[]): SmartSortRuleBundleDocument {
        return {
            schemaVersion: SMART_SORT_RULE_BUNDLE_SCHEMA_VERSION,
            rules: rules.map((rule) => ({
                ruleId: rule.ruleId,
                name: rule.name,
                pattern: rule.pattern,
                flags: rule.flags,
                captureKind: rule.captureKind,
                ...(rule.description != null ? { description: rule.description } : {}),
                enabled: rule.enabled,
                sortOrder: rule.sortOrder,
            })),
        };
    },

    /**
   * Parses + validates an unknown payload as a bundle document.
   *
   * 这里是 bundle 文档的 schema 入口边界：decode 失败（CONFIG_DECODE_INVALID_SCHEMA）
   * 沿 `Result.err` 回传，由 service / app 的导入通道贴「YAML 无效」标签，保持既有错误契约。
   *
   * nm-style: keep-public — D10 bundle 交换单元的 decode 半边（v1 `example`→`description` 兼容迁移 + schema 边界），旧导出可导入的兼容契约由本方法承载；唯一生产调用方 api/service/smart-sort-rule 的导入通道只消费文档。
   */
    decodeBundle(raw: unknown): Result<SmartSortRuleBundleDocument, AppError> {
        // v1 兼容映射：旧文档的 `example` 字段挪到 `description`，schemaVersion
        // 改写为 2。仅识别 schemaVersion===1 且逐条规则只做字段搬运（无 example
        // 的规则原样通过，description 与 example 同时存在时以 description 为准）。
        let migrated = raw;
        if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
            const doc = raw as { schemaVersion?: unknown; rules?: unknown; [key: string]: unknown };
            if (doc.schemaVersion === 1 && Array.isArray(doc.rules)) {
                migrated = {
                    ...doc,
                    schemaVersion: SMART_SORT_RULE_BUNDLE_SCHEMA_VERSION,
                    rules: doc.rules.map((rule) => {
                        if (typeof rule !== "object" || rule === null || Array.isArray(rule)) {
                            return rule;
                        }
                        const r = rule as Record<string, unknown>;
                        if (r.description !== undefined || r.example === undefined) {
                            return r;
                        }
                        const { example, ...rest } = r;
                        return { ...rest, description: example };
                    }),
                };
            }
        }
        // decode 已 Result 化（错误通道迁移四期）；decode 失败（CONFIG_DECODE_INVALID_SCHEMA）
        // 原样接力，由 service / app 的导入通道贴「YAML 无效」标签。
        const decoded = SerializationDecode.decode(migrated, smartSortRuleBundleDocumentSchema);
        return decoded;
    },

    /**
     * Bundle rules → domain entities（时间戳由导入方重新分配；captureKind 缺省 smart，D13）。
     * nm-style: keep-public — bundle → 领域实体的落库形状契约（sortOrder 按导入序重排 + 时间戳重分配 + captureKind 缺省）由本方法承载；唯一生产调用方 api/service/smart-sort-rule 的导入通道只消费实体。
     */
    bundleRulesToEntities(doc: SmartSortRuleBundleDocument, nowMs: number): SmartSortRule[] {
        return doc.rules.map((rule, index) => ({
            ruleId: rule.ruleId,
            name: rule.name,
            pattern: rule.pattern,
            flags: rule.flags,
            captureKind: rule.captureKind ?? "smart",
            description: rule.description ?? null,
            enabled: rule.enabled,
            sortOrder: index + 1,
            createdAtMs: nowMs,
            updatedAtMs: nowMs,
        }));
    },
} as const;
