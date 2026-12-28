/**
 * 备份表仓储端口：对调用方给定的连接做备份表的整组快照导出、副本清空与单事务写回。
 *
 * 连接是调用时才知道的值（导出链的活动连接、导入链的活动 / 恢复连接、ATTACH 上来的副本），
 * 各方法首参收。按单表读写的原语见 {@link BackupPort}。
 *
 * @module domain/repository/backup/port/backup-table.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { TdbcConnection } from "@/api/driver/tdbc.js";
import type { BackupTableSnapshot } from "@/api/model/backup/backup-tables.js";

export interface BackupTablePort {
    /** 把全部备份表读成一份快照。 */
    dump(conn: TdbcConnection): Promise<Result<BackupTableSnapshot, AppError>>;

    /** 把 `attachPath` 上的库 ATTACH 成 `alias`，清空它的全部备份表，再 DETACH。 */
    scrubAttached(conn: TdbcConnection, attachPath: string, alias: string): Promise<Result<void, AppError>>;

    /** 单事务：先清空这条连接下的全部备份表，再把快照写回去。 */
    restore(conn: TdbcConnection, snapshot: BackupTableSnapshot): Promise<Result<void, AppError>>;
}
