/**
 * 数据库备份中需排除/保留的服务商相关表定义。
 *
 * @module api/model/backup/backup-tables
 */

import type { Row } from "@/api/driver/tdbc.js";

/** 导出备份时需清除、导入时需保留的服务商三张表与 MCP 服务器表（顺序与 DDL 无关）。 */
export const DB_BACKUP_TABLES = [
    "secret",
    "llm_provider",
    "llm_saved_model",
    "mcp_server",
] as const;

/** {@link DB_BACKUP_TABLES} 中的表名。 */
export type BackupTableName =
    (typeof DB_BACKUP_TABLES)[number];

/**
 * 服务商三张表与 MCP 服务器表的行级快照，用于导入前 dump 与导入后 restore。
 */
export type BackupTableSnapshot = {
    readonly [K in BackupTableName]: Row[];
};
