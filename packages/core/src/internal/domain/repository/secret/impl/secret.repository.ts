/**
 * `secret` 表的仓储实现。
 *
 * @module domain/repository/secret/impl/secret.repository
 */

import { Result } from "@/api/common/errors/result.js";
import { SecretSql } from "@/internal/generated/sql/secret/secret.mapper.generated.js";
import { SecretRecord } from "@/internal/domain/model/secret/secret-record.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { SecretPort } from "../port/secret.port.js";
import type { AppError } from "@/api/common/errors/app-error.js";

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
}
