/**
 * `secret` 表的仓储实现。
 *
 * @module domain/repository/secret/impl/secret.repository
 */

import type { Row } from "@/api/driver/tdbc.js";
import { Result } from "@/api/common/errors/result.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { SecretSql } from "@/internal/generated/sql/secret/secret.mapper.generated.js";
import { SecretRecord } from "@/internal/domain/model/secret/secret-record.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { SecretPort } from "../port/secret.port.js";
import type { AppError } from "@/api/common/errors/app-error.js";

const log = LogFactory.create("secret.repository");

export class SecretRepository extends BaseRepository implements SecretPort {
    async queryByRefs(refs: readonly string[]): Promise<Result<SecretRecord[], AppError>> {
        if (refs.length > 0) {
            const rows = await this.tdbcTemplate.query(SecretSql.queryByRefs, { refs });
            return Result.ok(rows.map((row) => new SecretRecord(String(row.ref), String(row.ciphertext), String(row.algo), Number(row.updated_at_ms))));
        }
        return Result.ok([]);
    }

    async insert(record: SecretRecord): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(SecretSql.insert, { ref: record.ref, ciphertext: record.ciphertext, algo: record.algo, updatedAtMs: record.updatedAtMs });
        return Result.ok(undefined);
    }

    async deleteByRefs(refs: readonly string[]): Promise<Result<number, AppError>> {
        if (refs.length > 0) {
            const result = await this.tdbcTemplate.execute(SecretSql.deleteByRefs, { refs });
            return Result.ok(result.changes);
        }
        return Result.ok(0);
    }

    async dumpBackupRows(): Promise<Result<Row[], AppError>> {
        const rows = await this.tdbcTemplate.query(SecretSql.dumpBackupRows, {});
        return Result.ok(rows);
    }

    async scrubBackupRows(alias?: string): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(SecretSql.scrubBackupRows, { alias });
        return Result.ok(undefined);
    }

    async restoreBackupRows(rows: readonly Row[]): Promise<Result<void, AppError>> {
        if (rows.length > 0) {
            const tableColumns = new Set((await this.tdbcTemplate.query<{ name: string }>(SecretSql.backupRestoreColumns, {})).map((r) => r.name));
            const columns = Object.keys(rows[0]!).filter((column) => {
                if (!tableColumns.has(column)) {
                    log.warn("restore 丢弃目标表不认识的列", { table: "secret", column });
                    return false;
                }
                return true;
            });
            const parametersList = rows.map((row) => columns.map((column) => row[column] ?? null));
            await this.tdbcTemplate.batch(SecretSql.backupRestoreRows, { columns }, parametersList);
        }
        return Result.ok(undefined);
    }
}
