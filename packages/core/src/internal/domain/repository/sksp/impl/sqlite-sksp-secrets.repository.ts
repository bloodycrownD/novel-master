/**
 * SQLite `sksp_secrets` repository（数据库备份链的整表读 / 清空 / 快照写回）。
 *
 * 逐 ref 的密文读写住驱动底座 `BaseSqliteSecretStore`（api/driver/driver-kit/sksp），
 * 本仓储只承接数据库备份对这张表的整表操作——dump / scrub / restore 与 llm_provider、
 * llm_saved_model 的备份原语同构。
 *
 * @module domain/repo/sksp/sqlite-sksp-secrets.repository
 */

import type { Row } from "@/api/driver/tdbc.js";
import { SkspSql } from "@/internal/generated/sql/sksp/sksp.mapper.generated.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { SkspSecretsPort } from "../port/sksp-secrets.port.js";

const log = LogFactory.create("provider.table-snapshot");

/** TDBC-backed `sksp_secrets` repository. */
export class SqliteSkspSecretsRepository extends BaseRepository implements SkspSecretsPort {
    async dumpBackupRows(): Promise<Result<Row[], AppError>> {
        const rows = await this.tdbcTemplate.query(SkspSql.dumpBackupRows, {});
        return Result.ok(rows);
    }

    async scrubBackupRows(alias?: string): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(SkspSql.scrubBackupRows, { alias });
        return Result.ok(undefined);
    }

    // nm-style: keep-public — SkspSecretsPort 端口方法：db-backup 备份仓储的快照写回原语，与另两表同构。
    async restoreBackupRows(rows: readonly Row[]): Promise<Result<void, AppError>> {
        if (rows.length !== 0) {
            // 列交集过滤：快照行的列可能与目标表实际列不对齐（跨版本备份——新端
            // dump 出的列、旧格式表没有），只 INSERT 两边都有的列；被丢弃
            // 的列打一条日志不静默，落值走目标表 DEFAULT。
            const tableColumns = new Set((await this.tdbcTemplate.query<{ name: string }>(SkspSql.backupRestoreColumns, {})).map((r) => r.name));
            const columns = Object.keys(rows[0]!).filter((column) => {
                if (tableColumns.has(column)) return true;
                log.warn("restore 丢弃目标表不认识的列", { table: "sksp_secrets", column });
                return false;
            });
            const parametersList = rows.map((row) => columns.map((column) => row[column] ?? null));
            await this.tdbcTemplate.batch(SkspSql.backupRestoreRows, { columns }, parametersList);
        }
        return Result.ok(undefined);
    }
}
