/**
 * `llm_saved_model` 表的读写。
 *
 * @module domain/repository/model/port/model.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Model } from "@/api/model/provider/model.js";
import type { ModelSettings } from "@/api/model/provider/model-settings.js";
import type { ModelQueryParams } from "@/internal/domain/model/model/model-service-types.js";

/** 删除条件：至少给一个，全空不发语句。 */
export interface ModelDeleteParams {
    readonly id?: string;
    readonly ids?: readonly string[];
    readonly providerId?: string;
    readonly providerIds?: readonly string[];
}

/** 更新内容：id 指明改哪一行，其余列只有传了值才写。 */
export interface ModelChanges {
    readonly id: string;
    readonly modelName?: string;
    readonly settings?: ModelSettings;
    readonly enabled?: boolean;
    readonly updatedAtMs?: number;
    /** 按模型持久化的 token 估算累加器 JSON 原文；不进 {@link Model} 实体。 */
    readonly tokenEstimatorJson?: string;
}

export interface ModelPort {
    /** 按条件列行，按 vendor_model_id、model_name 排序；条件都可省略。 */
    queryByParams(params: ModelQueryParams): Promise<Result<Model[], AppError>>;

    /** 条件同 queryByParams，取排在第一的行；没有返回 null。 */
    queryById(params: ModelQueryParams): Promise<Result<Model | null, AppError>>;

    /** 按 id 点查 token 估算累加器 JSON 原文；没有行或为 NULL 返回 null。 */
    queryEstimatorById(id: string): Promise<Result<string | null, AppError>>;

    insert(model: Model): Promise<Result<void, AppError>>;

    /** 只写改动对象里传了值的列；返回改到的行数。 */
    updateByParams(changes: ModelChanges): Promise<Result<number, AppError>>;

    /** 按条件删除；返回删掉的行数。 */
    deleteByParams(params: ModelDeleteParams): Promise<Result<number, AppError>>;
}
