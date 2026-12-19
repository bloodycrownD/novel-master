import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Row } from "@/api/driver/tdbc.js";
import type { SavedModel } from "@/api/model/provider/saved-model.js";
import type { SavedModelSettings } from "@/api/model/provider/saved-model-settings.js";

/** llm_saved_model 行查询条件：字段都可省略，传了才作为 WHERE 条件。 */
export interface SavedModelQueryParams {
    readonly id?: string;
    readonly ids?: readonly string[];
    readonly providerId?: string;
    readonly providerIds?: readonly string[];
    readonly enabled?: boolean;
}

/** llm_saved_model 行的更新内容：调用方读出整行、改完后的全部可改列。 */
export class SavedModelChanges {
    readonly modelName: string;
    readonly settings: SavedModelSettings;
    readonly enabled: boolean;
    readonly updatedAtMs: number;

    constructor(modelName: string, settings: SavedModelSettings, enabled: boolean, updatedAtMs: number) {
        this.modelName = modelName;
        this.settings = settings;
        this.enabled = enabled;
        this.updatedAtMs = updatedAtMs;
    }
}

/** `llm_saved_model` 表的读写。 */
export interface SavedModelPort {
    /** 按条件列行，按 vendor_model_id、model_name 排序；条件都可省略。 */
    queryByParams(params: SavedModelQueryParams): Promise<Result<SavedModel[], AppError>>;

    /** 按 id 取一行；不存在返回 null。 */
    queryById(id: string): Promise<Result<SavedModel | null, AppError>>;

    insert(model: SavedModel): Promise<Result<void, AppError>>;

    /** 按 id 更新全部可改列；返回是否改到行。 */
    updateById(id: string, changes: SavedModelChanges): Promise<Result<boolean, AppError>>;

    /** 按 id 删除一行；返回是否删到行。 */
    deleteById(id: string): Promise<Result<boolean, AppError>>;

    /** 删除某服务商下的全部模型行；返回删除行数。 */
    deleteByProviderId(providerId: string): Promise<Result<number, AppError>>;

    /** 整表读出全量行（备份导出）。 */
    dumpBackupRows(): Promise<Result<Row[], AppError>>;

    /** 清空整表（`alias` 缺省清主库，给了清 ATTACH 副本的 `alias.table`）。 */
    scrubBackupRows(alias?: string): Promise<Result<void, AppError>>;

    /** 快照行写回（列交集过滤后批量插入）。 */
    restoreBackupRows(rows: readonly Row[]): Promise<Result<void, AppError>>;
}
