/**
 * `llm_saved_model` 表的读写。
 *
 * @module domain/repository/provider/port/model.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Row } from "@/api/driver/tdbc.js";
import type { Model } from "@/api/model/provider/model.js";
import type { ModelSettings } from "@/api/model/provider/model-settings.js";

/** 查询条件：字段都可省略，传了才作为 WHERE 条件。 */
export interface ModelQueryParams {
    readonly id?: string;
    readonly ids?: readonly string[];
    readonly providerId?: string;
    readonly providerIds?: readonly string[];
    readonly enabled?: boolean;
}

/** 删除条件：至少给一个，全空不发语句。 */
export interface ModelDeleteParams {
    readonly id?: string;
    readonly ids?: readonly string[];
    readonly providerId?: string;
    readonly providerIds?: readonly string[];
}

/** 更新内容：id 指明改哪一行，其余列只有传了值才写。 */
export class ModelChanges {
    readonly id: string;
    readonly modelName: string | undefined;
    readonly settings: ModelSettings | undefined;
    readonly enabled: boolean | undefined;
    readonly updatedAtMs: number | undefined;

    constructor(fields: { id: string; modelName?: string; settings?: ModelSettings; enabled?: boolean; updatedAtMs?: number }) {
        this.id = fields.id;
        this.modelName = fields.modelName;
        this.settings = fields.settings;
        this.enabled = fields.enabled;
        this.updatedAtMs = fields.updatedAtMs;
    }
}

export interface ModelPort {
    /** 按条件列行，按 vendor_model_id、model_name 排序；条件都可省略。 */
    queryByParams(params: ModelQueryParams): Promise<Result<Model[], AppError>>;

    /** 条件同 queryByParams，取排在第一的行；没有返回 null。 */
    queryById(params: ModelQueryParams): Promise<Result<Model | null, AppError>>;

    insert(model: Model): Promise<Result<void, AppError>>;

    /** 只写改动对象里传了值的列；返回改到的行数。 */
    updateByParams(changes: ModelChanges): Promise<Result<number, AppError>>;

    /** 按条件删除；返回删掉的行数。 */
    deleteByParams(params: ModelDeleteParams): Promise<Result<number, AppError>>;

    /** 整表读出全量行（备份导出）。 */
    dumpBackupRows(): Promise<Result<Row[], AppError>>;

    /** 清空整表（`alias` 缺省清主库，给了清 ATTACH 副本的 `alias.table`）。 */
    scrubBackupRows(alias?: string): Promise<Result<void, AppError>>;

    /** 快照行写回（列交集过滤后批量插入）。 */
    restoreBackupRows(rows: readonly Row[]): Promise<Result<void, AppError>>;
}
