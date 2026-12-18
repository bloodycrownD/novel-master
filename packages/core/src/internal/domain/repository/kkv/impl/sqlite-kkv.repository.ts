/**
 * TDBC 模板驱动的 `kkv_entry` 仓储。
 *
 * @module domain/repo/kkv/sqlite-kkv.repository
 */

import { KkvSql } from "@/internal/generated/sql/kkv/kkv.mapper.generated.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { KkvEntry } from "../../../model/kkv/kkv-entry.js";
import type { KkvPort } from "../port/kkv.port.js";

/**
 * TDBC-backed `kkv_entry` repository.
 */
export class SqliteKkvRepository extends BaseRepository implements KkvPort {
    async listKeys(module: string): Promise<Result<string[], AppError>> {
        const rows = await this.tdbcTemplate.query<{ key: string }>(KkvSql.listKeysByModule, { module });
        return Result.ok(rows.map((row) => String(row.key)));
    }

    async get(module: string, key: string): Promise<Result<KkvEntry | null, AppError>> {
        const rows = await this.tdbcTemplate.query(KkvSql.getByKey, { module, key });
        if (rows.length === 0) {
            return Result.ok(null);
        }
        const row = rows[0]!;
        return Result.ok({ module: String(row.module), key: String(row.key), value: String(row.value) });
    }

    async set(module: string, key: string, value: string): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(KkvSql.upsert, { module, key, value });
        return Result.ok(undefined);
    }

    async delete(module: string, key: string): Promise<Result<boolean, AppError>> {
        const result = await this.tdbcTemplate.execute(KkvSql.deleteByKey, { module, key });
        return Result.ok(result.changes > 0);
    }
}
