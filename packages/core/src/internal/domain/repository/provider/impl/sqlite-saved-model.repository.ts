/**
 * SQLite `llm_saved_model` repository。
 *
 * @module domain/repo/provider/sqlite-saved-model.repository
 */

import type { Row } from "@/api/driver/tdbc.js";
import { LlmSavedModelSql } from "@/internal/generated/sql/provider/llm_saved_model.mapper.generated.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { SavedModelSettingsJson } from "../../../model/provider/saved-model-settings-from-json.js";
import { SavedModel } from "@/api/model/provider/saved-model.js";
import { BaseRepository } from "../../common/base.repository.js";
import { type SavedModelDeleteParams, type SavedModelPort, type SavedModelQueryParams, SavedModelChanges } from "../port/saved-model.port.js";

const log = LogFactory.create("provider.table-snapshot");

/** 行 → 实体：settings 解码失败时原样返回失败。 */
function rowToSaved(row: Row): Result<SavedModel, AppError> {
    const settings = SavedModelSettingsJson.fromJson(JSON.parse(String(row.settings_json)) as unknown);
    if (!settings.ok) return Result.err(settings.error);
    return Result.ok(new SavedModel({
        id: String(row.id),
        providerId: String(row.provider_id),
        vendorModelId: String(row.vendor_model_id),
        modelName: String(row.model_name),
        settings: settings.value,
        enabled: Number(row.enabled) !== 0,
        createdAtMs: Number(row.created_at_ms),
        updatedAtMs: Number(row.updated_at_ms),
    }));
}

/** TDBC-backed `llm_saved_model` repository. */
export class SqliteSavedModelRepository extends BaseRepository implements SavedModelPort {
    async queryByParams(params: SavedModelQueryParams): Promise<Result<SavedModel[], AppError>> {
        if (params.ids?.length !== 0 && params.providerIds?.length !== 0) {
            const rows = await this.tdbcTemplate.query(LlmSavedModelSql.queryByParams, {
                id: params.id,
                ids: params.ids,
                providerId: params.providerId,
                providerIds: params.providerIds,
                enabled: params.enabled === undefined ? undefined : Number(params.enabled),
            });
            return this.toSavedModels(rows);
        }
        return Result.ok([]);
    }

    async queryById(params: SavedModelQueryParams): Promise<Result<SavedModel | null, AppError>> {
        const rows = await this.queryByParams(params);
        if (!rows.ok) { return Result.err(rows.error); }
        return Result.ok(rows.value[0] ?? null);
    }

    async insert(model: SavedModel): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(LlmSavedModelSql.insert, {
            id: model.id,
            providerId: model.providerId,
            vendorModelId: model.vendorModelId,
            modelName: model.modelName,
            settingsJson: JSON.stringify(SavedModelSettingsJson.toJson(model.settings)),
            enabled: Number(model.enabled),
            createdAtMs: model.createdAtMs,
            updatedAtMs: model.updatedAtMs,
        });
        return Result.ok(undefined);
    }

    async updateByParams(changes: SavedModelChanges): Promise<Result<number, AppError>> {
        const result = await this.tdbcTemplate.execute(LlmSavedModelSql.updateByParams, {
            id: changes.id,
            modelName: changes.modelName,
            settingsJson: changes.settings === undefined ? undefined : JSON.stringify(SavedModelSettingsJson.toJson(changes.settings)),
            enabled: changes.enabled === undefined ? undefined : Number(changes.enabled),
            updatedAtMs: changes.updatedAtMs,
        });
        return Result.ok(result.changes);
    }

    async deleteByParams(params: SavedModelDeleteParams): Promise<Result<number, AppError>> {
        if (params.id != null || params.ids != null || params.providerId != null || params.providerIds != null) {
            const result = await this.tdbcTemplate.execute(LlmSavedModelSql.deleteByParams, {
                id: params.id,
                ids: params.ids,
                providerId: params.providerId,
                providerIds: params.providerIds,
            });
            return Result.ok(result.changes);
        }
        const failure: Result<number, AppError> = Result.err(new AppError("PROVIDER_INVALID_ARGUMENT", { detail: "删除已保存模型需要至少一个条件" }));
        return failure;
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
