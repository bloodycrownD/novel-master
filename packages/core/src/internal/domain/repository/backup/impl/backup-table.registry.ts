/**
 * 备份登记表：每张表登记自己的清空规则（一条模板语句 + 该语句的固定参数）。
 *
 * @module domain/repository/backup/impl/backup-table.registry
 */

import type { BackupTableName } from "@/api/model/backup/backup-tables.js";
import { BackupSql } from "@/internal/generated/sql/backup/backup.mapper.generated.js";

/** 一张备份表的清空规则：模板语句 + 固定参数（表名来自备份登记表常量）。 */
export interface BackupTableScrubRule {
    readonly statement: string;
    readonly params: Readonly<Record<string, unknown>>;
}

/** 备份登记表的清空规则表：`Record` 按表名穷尽，新表必须登记自己的清理规则。 */
export const BackupTableRegistry: Readonly<Record<BackupTableName, BackupTableScrubRule>> = {
    secret: { statement: BackupSql.scrubBackupRows, params: { table: "secret" } },
    llm_provider: { statement: BackupSql.scrubBackupRows, params: { table: "llm_provider" } },
    llm_saved_model: { statement: BackupSql.scrubBackupRows, params: { table: "llm_saved_model" } },
    mcp_server: { statement: BackupSql.scrubBackupRows, params: { table: "mcp_server" } },
    web_site: { statement: BackupSql.scrubBackupRows, params: { table: "web_site" } },
};
