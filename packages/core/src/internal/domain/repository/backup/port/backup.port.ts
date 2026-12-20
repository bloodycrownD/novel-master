/**
 * 备份仓储端口：按表名导出 / 清空 / 写回整表行。
 *
 * @module domain/repository/backup/port/backup.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Row } from "@/api/driver/tdbc.js";
import type { BackupTableName } from "@/api/model/backup/backup-tables.js";

/** 备份仓储：表名只接受备份登记表里的表名常量，不接受外部输入。 */
export interface BackupPort {
    /** 整表读出全量行（备份导出）。 */
    dumpBackupRows(table: BackupTableName): Promise<Result<Row[], AppError>>;

    /** 按该表登记的清理规则清空（`alias` 缺省清主库，给了清 ATTACH 副本的 `alias.table`）。 */
    scrubBackupRows(table: BackupTableName, alias?: string): Promise<Result<void, AppError>>;

    /** 快照行写回该表（丢弃目标表不认识的列后批量插入）。 */
    restoreBackupRows(table: BackupTableName, rows: readonly Row[]): Promise<Result<void, AppError>>;
}
