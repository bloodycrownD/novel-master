/**
 * 备份表仓储：对给定连接做备份表的整组快照导出、清空与写回。
 *
 * 按单表读写的原语住 {@link BackupRepository}，这里按连接现建一份来用。
 * restore 与 scrubAttached 动 secret 表前先幂等建一遍表，旧版本导出的备份库（只有 sksp_secrets）
 * 也能恢复与清空。
 *
 * @module domain/repository/backup/impl/backup-table.repository
 */

import type { Row, TdbcConnection } from "@/api/driver/tdbc.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { DB_BACKUP_TABLES, type BackupTableName, type BackupTableSnapshot } from "@/api/model/backup/backup-tables.js";
import { SECRET_SCHEMA_STATEMENTS } from "@/internal/generated/schema/schema.generated.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { TdbcTransaction } from "@/internal/infra/tdbc/logic/transaction-helper.js";
import { BackupSql } from "@/internal/generated/sql/backup/backup.mapper.generated.js";
import { BackupRepository } from "./backup.repository.js";
import type { BackupTablePort } from "../port/backup-table.port.js";

/** 清空顺序：先子后父（saved_model / mcp_server → provider → secret），避免 FK 约束。 */
const BACKUP_SCRUB_ORDER: readonly BackupTableName[] = ["llm_saved_model", "mcp_server", "llm_provider", "secret"];
/** 写回顺序：先父后子（provider → saved_model → mcp_server → secret）。 */
const BACKUP_RESTORE_ORDER: readonly BackupTableName[] = ["llm_provider", "llm_saved_model", "mcp_server", "secret"];

export class BackupTableRepository implements BackupTablePort {
    async dump(conn: TdbcConnection): Promise<Result<BackupTableSnapshot, AppError>> {
        const backupRepository = new BackupRepository(new TdbcTemplate(conn));
        const snapshot: Partial<Record<BackupTableName, Row[]>> = {};
        for (const table of DB_BACKUP_TABLES) {
            const rows = await backupRepository.dumpBackupRows(table);
            if (!rows.ok) {
                return Result.err(rows.error);
            }
            snapshot[table] = rows.value;
        }
        return Result.ok(snapshot as BackupTableSnapshot);
    }

    async scrubAttached(conn: TdbcConnection, attachPath: string, alias: string): Promise<Result<void, AppError>> {
        const tdbcTemplate = new TdbcTemplate(conn);
        await tdbcTemplate.execute(BackupSql.attachDatabase, { attachPath, alias });
        try {
            await this.ensureSecretTable(conn);
            return await this.scrubAll(conn, alias);
        } finally {
            await tdbcTemplate.execute(BackupSql.detachDatabase, { alias });
        }
    }

    async restore(conn: TdbcConnection, snapshot: BackupTableSnapshot): Promise<Result<void, AppError>> {
        return TdbcTransaction.runForResult(conn, async (tx) => {
            await this.ensureSecretTable(tx);
            const backupRepository = new BackupRepository(new TdbcTemplate(tx));
            for (const table of BACKUP_SCRUB_ORDER) {
                TdbcTransaction.unwrapOrRollback(await backupRepository.scrubBackupRows(table));
            }
            for (const table of BACKUP_RESTORE_ORDER) {
                TdbcTransaction.unwrapOrRollback(await backupRepository.restoreBackupRows(table, snapshot[table]));
            }
        });
    }

    /** 按先子后父的顺序清空连接（或 ATTACH 前缀）下的全部备份表，避免 FK 约束。 */
    private async scrubAll(conn: TdbcConnection, alias?: string): Promise<Result<void, AppError>> {
        const backupRepository = new BackupRepository(new TdbcTemplate(conn));
        for (const table of BACKUP_SCRUB_ORDER) {
            const cleared = await backupRepository.scrubBackupRows(table, alias);
            if (!cleared.ok) {
                return Result.err(cleared.error);
            }
        }
        return Result.ok(undefined);
    }

    /** 旧版本导出的副本没有 secret 表：动 secret 之前先幂等建表（旧表 sksp_secrets 留着，等下次启动升级处理）。 */
    private async ensureSecretTable(conn: TdbcConnection): Promise<void> {
        for (const statement of SECRET_SCHEMA_STATEMENTS) {
            await conn.execute(statement);
        }
    }
}
