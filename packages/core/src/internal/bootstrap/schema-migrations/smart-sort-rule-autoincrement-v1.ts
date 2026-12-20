/**
 * `smart-sort-rule-autoincrement-v1`：smart_sort_rule 主键从 rule_id TEXT 改为自增整数 id，
 * 新增 builtin 标记列；内置规则映射到固定整数编号（1..7），其余规则按 sort_order 升序依次
 * 分配自增编号，保持相对顺序。
 *
 * 可重入：探测旧列 rule_id 是否还在，不在即跳过；DDL 先 DROP 临时表再建新表，搬行完成后
 * 删旧表、改名并重建排序索引。全部操作在 bootstrap 单事务内，任一步失败整体回滚。
 *
 * @module bootstrap/schema-migrations/smart-sort-rule-autoincrement-v1
 */

import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { SmartSortRuleMigrationSql } from "@/internal/generated/migration/smart_sort_rule_migration.mapper.generated.js";
import type { SchemaMigration, SchemaMigrationHooks } from "./schema-migration.js";

const CREATE_SMART_SORT_RULE_NEW_TABLE_SQL = `CREATE TABLE smart_sort_rule_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  pattern TEXT NOT NULL,
  flags TEXT NOT NULL DEFAULT '' CHECK (flags NOT GLOB '*[^gimsuy]*'),
  capture_kind TEXT NOT NULL DEFAULT 'smart' CHECK (capture_kind IN ('smart', 'fixed_min', 'fixed_max')),
  description TEXT,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  sort_order INTEGER NOT NULL,
  builtin INTEGER NOT NULL DEFAULT 0 CHECK (builtin IN (0, 1)),
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL
)`;
const DROP_SMART_SORT_RULE_NEW_TABLE_SQL = "DROP TABLE IF EXISTS smart_sort_rule_new";
const DROP_OLD_TABLE_SQL = "DROP TABLE smart_sort_rule";
const RENAME_NEW_TABLE_SQL = "ALTER TABLE smart_sort_rule_new RENAME TO smart_sort_rule";
const CREATE_SORT_ORDER_INDEX_SQL = "CREATE INDEX IF NOT EXISTS idx_smart_sort_rule_order ON smart_sort_rule(sort_order)";

const LEGACY_BUILTIN_IDS: Readonly<Record<string, number>> = {
    "builtin-zh-prologue": 1,
    "builtin-zh-finale": 2,
    "builtin-zh-extra": 3,
    "builtin-zh-volume-chapter": 4,
    "builtin-zh-chapter": 5,
    "builtin-en-chapter": 6,
    "builtin-numeric": 7,
};

export const SmartSortRuleAutoincrementV1: SchemaMigration = {
    id: "smart-sort-rule-autoincrement-v1",
    async up(tx: TdbcConnection, hooks?: SchemaMigrationHooks): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        const ruleIdColumns = await tdbcTemplate.query<{ n: number }>(SmartSortRuleMigrationSql.countRuleIdColumn, {});
        if (Number(ruleIdColumns[0]?.n ?? 0) === 0) {
            return;
        }
        hooks?.onStep?.("1");
        await tdbcTemplate.execute(DROP_SMART_SORT_RULE_NEW_TABLE_SQL, {});
        await tdbcTemplate.execute(CREATE_SMART_SORT_RULE_NEW_TABLE_SQL, {});
        const legacyRows = await tdbcTemplate.query<{ ruleId: string; name: string; pattern: string; flags: string; captureKind: string; description: string | null; enabled: number; sortOrder: number; createdAtMs: number; updatedAtMs: number }>(SmartSortRuleMigrationSql.listLegacyRules, {});
        let nextUserId = Math.max(...Object.values(LEGACY_BUILTIN_IDS)) + 1;
        for (const row of legacyRows) {
            const builtinId = LEGACY_BUILTIN_IDS[String(row.ruleId)];
            const id = builtinId ?? nextUserId++;
            const builtin = builtinId === undefined ? 0 : 1;
            await tdbcTemplate.execute(SmartSortRuleMigrationSql.insertMappedRule, { id, name: row.name, pattern: row.pattern, flags: row.flags, captureKind: row.captureKind, description: row.description, enabled: row.enabled, sortOrder: row.sortOrder, builtin, createdAtMs: row.createdAtMs, updatedAtMs: row.updatedAtMs });
        }
        hooks?.onStep?.("2");
        await tdbcTemplate.execute(DROP_OLD_TABLE_SQL, {});
        await tdbcTemplate.execute(RENAME_NEW_TABLE_SQL, {});
        await tdbcTemplate.execute(CREATE_SORT_ORDER_INDEX_SQL, {});
    },
};
