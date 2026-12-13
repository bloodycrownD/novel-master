/**
 * `schema_migrations` 登记表：ensure / 查询 / 写入。
 *
 * @module bootstrap/schema-migrations/schema-migrations-table
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SqlTemplateParser } from "@/internal/infra/sql-template/index.js";
import { SchemaMigrationsSql } from "@/internal/generated/migration/schema_migrations.mapper.generated.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/template-helper.js";

const parser = new SqlTemplateParser();

/**
 * ensure 的建表 DDL（DDL 通道豁免 mapper 的既有形态：migration-ddl.ts 同款——`*_SQL`
 * 常量 + TdbcTemplate.execute 下发，不在 NOVEL_MASTER_SCHEMA_STATEMENTS 内，迁移器
 * 先建表再跑迁移）。
 */
const CREATE_SCHEMA_MIGRATIONS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at_ms INTEGER NOT NULL
)`;

/**
 * `schema_migrations` 登记表操作族。
 */
export const SchemaMigrationsTable = {
    /** 确保 migration 登记表存在（不在 NOVEL_MASTER_SCHEMA_STATEMENTS 内）。 */
    async ensure(tx: TdbcConnection): Promise<void> {
        await TdbcTemplate.execute(tx, parser, CREATE_SCHEMA_MIGRATIONS_TABLE_SQL, {});
    },

    /** 一次读出全部已 apply 的 migration id（供 runner 避免 N+1）。 */
    async listAppliedIds(tx: TdbcConnection): Promise<Set<string>> {
        const rows = await TdbcTemplate.query<{ id: string }>(tx, parser, SchemaMigrationsSql.listAppliedIds, {});
        return new Set(rows.map((row) => String(row.id)));
    },

    /**
   * 登记 migration 已 apply（调用方须在同一事务内保证幂等）。
   *
   * nm-style: keep-public — 登记表写入口；TABLE/parser 是本模块私有建表状态，内联会让 runner 复刻表名与解析器。
   */
    async markApplied(tx: TdbcConnection, id: string, appliedAtMs: number): Promise<void> {
        await TdbcTemplate.execute(tx, parser, SchemaMigrationsSql.markApplied, { id, appliedAtMs });
    },
} as const;
