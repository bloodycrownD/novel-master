/**
 * 对已有 SQLite 表逐项检测并补齐缺失列（声明式 legacy 列对齐）。
 *
 * 与已删除的历史 migrate 不同：仅 ADD COLUMN，不 DROP、不 KKV 搬迁、不做 wire 迁移。
 *
 * @module bootstrap/schema-align/align-schema-columns
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SqlTemplateParser } from "@/internal/infra/sql-template/index.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/template-helper.js";
import { BootstrapProbeSql } from "@/internal/generated/migration/bootstrap_probe.mapper.generated.js";
import { SCHEMA_COLUMN_ALIGNMENTS } from "./schema-column-alignments.js";

const parser = new SqlTemplateParser();

/**
 * schema 列对齐操作族。
 */
export const SchemaColumnAlign = {
    /**
   * 对已有表逐项 pragma 检测并 ADD 缺失列；表不存在则跳过（新库由 DDL 创建）。
   *
   * `afterAdd` 仅在该次 ADD 列之后执行，避免每次 bootstrap 重复全表写。
   *
   * nm-style: keep-public — bootstrap 主编排（novel-master-bootstrap.ts）跨文件唯一调用，属 bootstrap 阶段入口。
   *
   * @param tx - 事务连接
   */
    async align(tx: TdbcConnection): Promise<void> {
        for (const alignment of SCHEMA_COLUMN_ALIGNMENTS) {
            const rows = await TdbcTemplate.query<{ name: string }>(tx, parser, BootstrapProbeSql.probeTableColumns, { tableName: alignment.table });
            const columnNames = new Set(rows.map((row) => row.name));
            if (columnNames.size === 0 || columnNames.has(alignment.column)) {
                continue;
            }
            await tx.execute(alignment.addColumnSql);
            if (alignment.afterAdd) {
                await alignment.afterAdd(tx);
            }
        }
    },
} as const;
