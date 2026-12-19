/**
 * SQLite `llm_saved_model` repository。
 *
 * @module domain/repo/provider/sqlite-saved-model.repository
 */

import type { Row } from "@/api/driver/tdbc.js";
import { LlmSavedModelSql } from "@/internal/generated/sql/provider/llm_saved_model.mapper.generated.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { SavedModelSettingsJson } from "../../../model/provider/saved-model-settings-from-json.js";
import type { SavedModel } from "@/api/model/provider/saved-model.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { SavedModelChanges, SavedModelPort, SavedModelQueryParams } from "../port/saved-model.port.js";

const log = LogFactory.create("provider.table-snapshot");

const ENABLED_TRUE = 1;
const ENABLED_FALSE = 0;

function enabledDbValue(enabled: boolean): number {
    return enabled ? ENABLED_TRUE : ENABLED_FALSE;
}

/** 行 → 实体转码：settings 解码失败经 `Result.err` 原样接力。 */
function rowToSaved(row: Row): Result<SavedModel, AppError> {
    const settings = SavedModelSettingsJson.fromJson(JSON.parse(String(row.settings_json)) as unknown);
    if (!settings.ok) return Result.err(settings.error);
    return Result.ok({
        id: String(row.id),
        providerId: String(row.provider_id),
        vendorModelId: String(row.vendor_model_id),
        modelName: String(row.model_name),
        settings: settings.value,
        enabled: Number(row.enabled) !== 0,
        createdAtMs: Number(row.created_at_ms),
        updatedAtMs: Number(row.updated_at_ms),
    });
}

function queryParams(params: SavedModelQueryParams): Record<string, unknown> {
    return {
        id: params.id,
        ids: params.ids,
        providerId: params.providerId,
        providerIds: params.providerIds,
        enabled: params.enabled === undefined ? undefined : enabledDbValue(params.enabled),
    };
}

/** TDBC-backed `llm_saved_model` repository. */
export class SqliteSavedModelRepository extends BaseRepository implements SavedModelPort {
    async queryByParams(params: SavedModelQueryParams): Promise<Result<SavedModel[], AppError>> {
        if (params.ids?.length !== 0 && params.providerIds?.length !== 0) {
            const rows = await this.tdbcTemplate.query(LlmSavedModelSql.queryByParams, queryParams(params));
            return this.toSavedModels(rows);
        }
        return Result.ok([]);
    }

    async queryById(id: string): Promise<Result<SavedModel | null, AppError>> {
        const rows = await this.tdbcTemplate.query(LlmSavedModelSql.queryByParams, queryParams({ id }));
        if (rows.length === 0) return Result.ok(null);
        return rowToSaved(rows[0]!);
    }

    async insert(model: SavedModel): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(LlmSavedModelSql.insert, {
            id: model.id,
            providerId: model.providerId,
            vendorModelId: model.vendorModelId,
            modelName: model.modelName,
            settingsJson: JSON.stringify(SavedModelSettingsJson.toJson(model.settings)),
            enabled: model.enabled ? 1 : 0,
            createdAtMs: model.createdAtMs,
            updatedAtMs: model.updatedAtMs,
        });
        return Result.ok(undefined);
    }

    async updateById(id: string, changes: SavedModelChanges): Promise<Result<boolean, AppError>> {
        const hasChanges = changes.modelName !== undefined || changes.settings !== undefined || changes.enabled !== undefined || changes.updatedAtMs !== undefined;
        if (hasChanges) {
            const result = await this.tdbcTemplate.execute(LlmSavedModelSql.updateById, {
                id,
                modelName: changes.modelName,
                settingsJson: changes.settings !== undefined ? JSON.stringify(SavedModelSettingsJson.toJson(changes.settings)) : undefined,
                enabled: changes.enabled === undefined ? undefined : enabledDbValue(changes.enabled),
                updatedAtMs: changes.updatedAtMs,
            });
            return Result.ok(result.changes > 0);
        }
        return Result.ok(false);
    }

    async deleteById(id: string): Promise<Result<boolean, AppError>> {
        const result = await this.tdbcTemplate.execute(LlmSavedModelSql.deleteByParams, { id });
        return Result.ok(result.changes > 0);
    }

    async deleteByProviderId(providerId: string): Promise<Result<number, AppError>> {
        const result = await this.tdbcTemplate.execute(LlmSavedModelSql.deleteByParams, { providerId });
        return Result.ok(result.changes);
    }

    async dumpBackupRows(): Promise<Result<Row[], AppError>> {
        const rows = await this.tdbcTemplate.query(LlmSavedModelSql.dumpBackupRows, {});
        return Result.ok(rows);
    }

    async scrubBackupRows(alias?: string): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(LlmSavedModelSql.scrubBackupRows, { alias });
        return Result.ok(undefined);
    }

    async restoreBackupRows(rows: readonly Row[]): Promise<Result<void, AppError>> {
        if (rows.length !== 0) {
            const tableColumns = new Set((await this.tdbcTemplate.query<{ name: string }>(LlmSavedModelSql.backupRestoreColumns, {})).map((r) => r.name));
            const columns = Object.keys(rows[0]!).filter((column) => {
                if (tableColumns.has(column)) return true;
                log.warn("restore 丢弃目标表不认识的列", { table: "llm_saved_model", column });
                return false;
            });
            const parametersList = rows.map((row) => columns.map((column) => row[column] ?? null));
            await this.tdbcTemplate.batch(LlmSavedModelSql.backupRestoreRows, { columns }, parametersList);
        }
        return Result.ok(undefined);
    }

    private toSavedModels(rows: readonly Row[]): Result<SavedModel[], AppError> {
        const out: SavedModel[] = [];
        for (const row of rows) {
            const saved = rowToSaved(row);
            if (!saved.ok) return Result.err(saved.error);
            out.push(saved.value);
        }
        return Result.ok(out);
    }
}
