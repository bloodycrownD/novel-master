/**
 * SQLite `llm_provider` repository。
 *
 * @module domain/repo/provider/sqlite-provider.repository
 */

import type { Row } from "@/api/driver/tdbc.js";
import { LlmProviderSql } from "@/internal/generated/sql/provider/llm_provider.mapper.generated.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { LlmProvider } from "@/api/model/provider/provider.js";
import { BaseRepository } from "../../common/base.repository.js";
import { type ProviderPort, ProviderChanges } from "../port/provider.port.js";

const log = LogFactory.create("provider.table-snapshot");

/** TDBC-backed `llm_provider` repository. */
export class SqliteProviderRepository extends BaseRepository implements ProviderPort {
    async queryAll(): Promise<Result<LlmProvider[], AppError>> {
        const rows = await this.tdbcTemplate.query(LlmProviderSql.queryByParams, {});
        return this.toProviders(rows);
    }

    async queryById(id: string): Promise<Result<LlmProvider | null, AppError>> {
        const rows = await this.tdbcTemplate.query(LlmProviderSql.queryByParams, { id });
        if (rows.length === 0) return Result.ok(null);
        return LlmProvider.fromRow(rows[0]!);
    }

    async insert(provider: LlmProvider): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(LlmProviderSql.insert, {
            id: provider.id,
            builtinKey: provider.builtinKey,
            protocol: provider.protocol,
            baseUrl: provider.baseUrl,
            displayName: provider.displayName,
            headersJson: JSON.stringify(provider.headers),
            bodyParamsJson: JSON.stringify(provider.bodyParams),
            isBuiltin: provider.isBuiltin ? 1 : 0,
            createdAtMs: provider.createdAtMs,
            updatedAtMs: provider.updatedAtMs,
        });
        return Result.ok(undefined);
    }

    async updateByParams(changes: ProviderChanges): Promise<Result<number, AppError>> {
        const result = await this.tdbcTemplate.execute(LlmProviderSql.updateByParams, {
            id: changes.id,
            protocol: changes.protocol,
            baseUrl: changes.baseUrl,
            displayName: changes.displayName,
            headersJson: changes.headers === undefined ? undefined : JSON.stringify(changes.headers),
            bodyParamsJson: changes.bodyParams === undefined ? undefined : JSON.stringify(changes.bodyParams),
            updatedAtMs: changes.updatedAtMs,
        });
        return Result.ok(result.changes);
    }

    async deleteById(id: string): Promise<Result<boolean, AppError>> {
        const result = await this.tdbcTemplate.execute(LlmProviderSql.deleteById, { id });
        return Result.ok(result.changes > 0);
    }

    async dumpBackupRows(): Promise<Result<Row[], AppError>> {
        const rows = await this.tdbcTemplate.query(LlmProviderSql.dumpBackupRows, {});
        return Result.ok(rows);
    }

    async scrubBackupRows(alias?: string): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(LlmProviderSql.scrubBackupRows, { alias });
        return Result.ok(undefined);
    }

    async restoreBackupRows(rows: readonly Row[]): Promise<Result<void, AppError>> {
        if (rows.length !== 0) {
            const tableColumns = new Set((await this.tdbcTemplate.query<{ name: string }>(LlmProviderSql.backupRestoreColumns, {})).map((r) => r.name));
            const columns = Object.keys(rows[0]!).filter((column) => {
                if (tableColumns.has(column)) return true;
                log.warn("restore 丢弃目标表不认识的列", { table: "llm_provider", column });
                return false;
            });
            const parametersList = rows.map((row) => columns.map((column) => row[column] ?? null));
            await this.tdbcTemplate.batch(LlmProviderSql.backupRestoreRows, { columns }, parametersList);
        }
        return Result.ok(undefined);
    }

    private toProviders(rows: readonly Row[]): Result<LlmProvider[], AppError> {
        const providers: LlmProvider[] = [];
        for (const row of rows) {
            const mapped = LlmProvider.fromRow(row);
            if (!mapped.ok) return Result.err(mapped.error);
            providers.push(mapped.value);
        }
        return Result.ok(providers);
    }
}
