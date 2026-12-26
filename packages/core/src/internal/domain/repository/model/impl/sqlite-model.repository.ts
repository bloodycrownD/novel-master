/**
 * SQLite `llm_saved_model` repository。
 *
 * @module domain/repo/provider/sqlite-model.repository
 */

import type { Row } from "@/api/driver/tdbc.js";
import { LlmSavedModelSql } from "@/internal/generated/sql/provider/llm_saved_model.mapper.generated.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { ModelSettingsJson } from "../../../model/provider/model-settings-from-json.js";
import { Model } from "@/api/model/provider/model.js";
import { BaseRepository } from "../../common/base.repository.js";
import { type ModelChanges, type ModelDeleteParams, type ModelPort } from "../port/model.port.js";
import type { ModelQueryParams } from "@/internal/domain/model/model/model-service-types.js";

/** TDBC-backed `llm_saved_model` repository. */
export class SqliteModelRepository extends BaseRepository implements ModelPort {
    async queryByParams(params: ModelQueryParams): Promise<Result<Model[], AppError>> {
        if (params.ids?.length !== 0 && params.providerIds?.length !== 0) {
            const rows = await this.tdbcTemplate.query(LlmSavedModelSql.queryByParams, {
                id: params.id,
                ids: params.ids,
                providerId: params.providerId,
                providerIds: params.providerIds,
                enabled: params.enabled === undefined ? undefined : Number(params.enabled),
                modelName: params.modelName,
            });
            return this.toModels(rows);
        }
        return Result.ok([]);
    }

    async queryById(params: ModelQueryParams): Promise<Result<Model | null, AppError>> {
        const rows = await this.queryByParams(params);
        if (!rows.ok) { return Result.err(rows.error); }
        return Result.ok(rows.value[0] ?? null);
    }

    async queryEstimatorById(id: string): Promise<Result<string | null, AppError>> {
        const rows = await this.tdbcTemplate.query<{ token_estimator_json: string | null }>(LlmSavedModelSql.queryEstimatorById, { id });
        const json = rows[0]?.token_estimator_json;
        if (json == null) { return Result.ok(null); }
        return Result.ok(String(json));
    }

    async insert(model: Model): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(LlmSavedModelSql.insert, {
            id: model.id,
            providerId: model.providerId,
            vendorModelId: model.vendorModelId,
            modelName: model.modelName,
            settingsJson: JSON.stringify(ModelSettingsJson.toJson(model.settings)),
            enabled: Number(model.enabled),
            createdAtMs: model.createdAtMs,
            updatedAtMs: model.updatedAtMs,
        });
        return Result.ok(undefined);
    }

    async updateByParams(changes: ModelChanges): Promise<Result<number, AppError>> {
        const result = await this.tdbcTemplate.execute(LlmSavedModelSql.updateByParams, {
            id: changes.id,
            modelName: changes.modelName,
            settingsJson: changes.settings === undefined ? undefined : JSON.stringify(ModelSettingsJson.toJson(changes.settings)),
            enabled: changes.enabled === undefined ? undefined : Number(changes.enabled),
            updatedAtMs: changes.updatedAtMs,
            tokenEstimatorJson: changes.tokenEstimatorJson,
        });
        return Result.ok(result.changes);
    }

    async deleteByParams(params: ModelDeleteParams): Promise<Result<number, AppError>> {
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

    private toModels(rows: readonly Row[]): Result<Model[], AppError> {
        const out: Model[] = [];
        for (const row of rows) {
            const settings = ModelSettingsJson.fromJson(JSON.parse(String(row.settings_json)) as unknown);
            if (!settings.ok) return Result.err(settings.error);
            out.push(new Model(String(row.id), String(row.provider_id), String(row.vendor_model_id), String(row.model_name), settings.value, Number(row.enabled) !== 0, Number(row.created_at_ms), Number(row.updated_at_ms)));
        }
        return Result.ok(out);
    }
}
