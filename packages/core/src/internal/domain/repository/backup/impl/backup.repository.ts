/**
 * 备份仓储：按表名执行整表读 / 按登记规则清空 / 快照写回。
 * SQL 按表名拼，表名只接受备份登记表里的表名常量（类型 + 运行时白名单双保险）。
 *
 * @module domain/repository/backup/impl/backup.repository
 */

import type { Row } from "@/api/driver/tdbc.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { assert } from "@/api/common/util/assert.js";
import { DB_BACKUP_TABLES, type BackupTableName } from "@/api/model/backup/backup-tables.js";
import { BackupSql } from "@/internal/generated/sql/backup/backup.mapper.generated.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { BackupPort } from "../port/backup.port.js";

const log = LogFactory.create("backup.repository");

/** 一张备份表的清空规则：模板语句 + 固定参数（表名来自备份登记表常量）。 */
interface BackupTableScrubRule {
    readonly statement: string;
    readonly params: Readonly<Record<string, unknown>>;
}

/** 备份登记表的清空规则表：`Record` 按表名穷尽，新表必须登记自己的清理规则。 */
const BackupTableRegistry: Readonly<Record<BackupTableName, BackupTableScrubRule>> = {
    secret: { statement: BackupSql.scrubBackupRows, params: { table: "secret" } },
    llm_provider: { statement: BackupSql.scrubBackupRows, params: { table: "llm_provider" } },
    llm_saved_model: { statement: BackupSql.scrubBackupRows, params: { table: "llm_saved_model" } },
    mcp_server: { statement: BackupSql.scrubBackupRows, params: { table: "mcp_server" } },
    web_site: { statement: BackupSql.scrubBackupRows, params: { table: "web_site" } },
};

/** 表名必须出现在备份登记表里（运行时白名单：`${table}` 只接受登记表中的常量）。 */
function checkedBackupTable(table: BackupTableName): BackupTableName {
    assert(DB_BACKUP_TABLES.includes(table), `未登记的备份表名：${String(table)}`);
    return table;
}

/** TDBC-backed 备份仓储。 */
export class BackupRepository extends BaseRepository implements BackupPort {
    async dumpBackupRows(table: BackupTableName): Promise<Result<Row[], AppError>> {
        const rows = await this.tdbcTemplate.query(BackupSql.dumpBackupRows, { table: checkedBackupTable(table) });
        return Result.ok(rows);
    }

    async scrubBackupRows(table: BackupTableName, alias?: string): Promise<Result<void, AppError>> {
        const rule = BackupTableRegistry[checkedBackupTable(table)];
        await this.tdbcTemplate.execute(rule.statement, { ...rule.params, alias });
        return Result.ok(undefined);
    }

    async restoreBackupRows(table: BackupTableName, rows: readonly Row[]): Promise<Result<void, AppError>> {
        if (rows.length !== 0) {
            const checkedTable = checkedBackupTable(table);
            const tableColumns = new Set((await this.tdbcTemplate.query<{ name: string }>(BackupSql.backupRestoreColumns, { table: checkedTable })).map((r) => r.name));
            const columns = Object.keys(rows[0]!).filter((column) => {
                if (!tableColumns.has(column)) {
                    log.warn("restore 丢弃目标表不认识的列", { table: checkedTable, column });
                    return false;
                }
                return true;
            });
            const parametersList = rows.map((row) => columns.map((column) => row[column] ?? null));
            await this.tdbcTemplate.batch(BackupSql.backupRestoreRows, { table: checkedTable, columns }, parametersList);
        }
        return Result.ok(undefined);
    }
}
