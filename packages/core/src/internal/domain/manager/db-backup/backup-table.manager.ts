/**
 * 服务商三表与 MCP 服务器表的备份编排管理器：dump / scrub / ATTACH 副本清空 / 单事务 restore。
 * 表级读写全部委托给备份仓储（按表名执行），本类只留顺序、事务与 ATTACH/DETACH 两条连接级语句。
 *
 * 连接是调用时才知道的值（导出链 deps 注入的活动连接、导入链的 live / restore 短连接），
 * 各公开方法首参收；备份仓储经 Transactional.scoped(conn) 的范围容器按行名现取
 * （scope.get("backupRepository")），单事务经 TdbcTransaction.runForResult 在同一条连接上开；
 * 快照的服务级校验（显示名非空、协议枚举、模型命中服务商主键）住导入管理器，restore 的前置门在事务外。
 * restore 与 scrubInDatabase 动 secret 表前先幂等建一遍表，旧版本导出的备份库（只有 sksp_secrets）
 * 也能恢复与清空。
 *
 * @module domain/manager/db-backup/backup-table.manager
 */

import type { Row, TdbcConnection } from "@/api/driver/tdbc.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { DB_BACKUP_TABLES, type BackupTableName, type BackupTableSnapshot } from "@/api/model/backup/backup-tables.js";
import { SECRET_SCHEMA_STATEMENTS } from "@/internal/generated/schema/schema.generated.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { TdbcTransaction } from "@/internal/infra/tdbc/logic/transaction-helper.js";
import { BackupSql } from "@/internal/generated/sql/backup/backup.mapper.generated.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";

/** 清空顺序：先子后父（saved_model / mcp_server → provider → secret），避免 FK 约束。 */
const BACKUP_SCRUB_ORDER: readonly BackupTableName[] = ["llm_saved_model", "mcp_server", "llm_provider", "secret"];
/** 写回顺序：先父后子（provider → saved_model → mcp_server → secret）。 */
const BACKUP_RESTORE_ORDER: readonly BackupTableName[] = ["llm_provider", "llm_saved_model", "mcp_server", "secret"];

/** TDBC-backed provider-table backup orchestration manager. */
export class BackupTableManager {
    // nm-style: keep-public — 服务商三表快照导出原语：maintenance/db-backup 经登记行 backupTableManager 调用，事务/连接参数由调用方上传。
    async dump(conn: TdbcConnection): Promise<Result<BackupTableSnapshot, AppError>> {
        const backupRepository = Transactional.scoped(conn).get("backupRepository");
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

    // nm-style: keep-public — 主库三表清空的 fixture 接缝（自 provider-table-snapshot 同名成员随迁）：生产清空走 scrubInDatabase（ATTACH 副本路径）与 restore（事务内 scrubAll），主库裸清空仅测试 setup 消费；生产没有等价入口，测试经它隔离表状态。
    async scrub(conn: TdbcConnection): Promise<Result<void, AppError>> {
        return await this.scrubAll(conn);
    }

    // nm-style: keep-public — ATTACH 副本清空原语：导入替换事务经登记行调用，连接是调用时才知道的值。
    async scrubInDatabase(conn: TdbcConnection, attachPath: string, alias: string): Promise<Result<void, AppError>> {
        const tdbcTemplate = new TdbcTemplate(conn);
        await tdbcTemplate.execute(BackupSql.attachDatabase, { attachPath, alias });
        try {
            // 旧版本导出的副本没有 secret 表：动 secret 之前先幂等建表（旧表 sksp_secrets 留着，等下次启动升级处理）。
            for (const statement of SECRET_SCHEMA_STATEMENTS) {
                await conn.execute(statement);
            }
            return await this.scrubAll(conn, alias);
        } finally {
            await tdbcTemplate.execute(BackupSql.detachDatabase, { alias });
        }
    }

    // nm-style: keep-public — 整库备份的恢复原语：导入链经登记行调用，连接是调用时才知道的值。
    async restore(conn: TdbcConnection, snapshot: BackupTableSnapshot): Promise<Result<void, AppError>> {
        return TdbcTransaction.runForResult(conn, async (tx) => {
            // 旧版本导出的备份库没有 secret 表：动 secret 之前先幂等建表（旧表 sksp_secrets 留着，等下次启动升级处理）。
            for (const statement of SECRET_SCHEMA_STATEMENTS) {
                await tx.execute(statement);
            }
            // 先子后父清空（savedModel / mcpServer → provider → secret，scrubAll 同序），再按先父后子写回。
            const backupRepository = Transactional.scoped(tx).get("backupRepository");
            for (const table of BACKUP_SCRUB_ORDER) {
                TdbcTransaction.unwrapOrRollback(await backupRepository.scrubBackupRows(table));
            }
            for (const table of BACKUP_RESTORE_ORDER) {
                TdbcTransaction.unwrapOrRollback(await backupRepository.restoreBackupRows(table, snapshot[table]));
            }
        });
    }

    /** 按先子后父的顺序清空连接（或 ATTACH 前缀）下的三张表与 mcp_server，避免 FK 约束。 */
    private async scrubAll(conn: TdbcConnection, alias?: string): Promise<Result<void, AppError>> {
        const backupRepository = Transactional.scoped(conn).get("backupRepository");
        for (const table of BACKUP_SCRUB_ORDER) {
            const cleared = await backupRepository.scrubBackupRows(table, alias);
            if (!cleared.ok) {
                return Result.err(cleared.error);
            }
        }
        return Result.ok(undefined);
    }
}
