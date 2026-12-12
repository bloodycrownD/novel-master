/**
 * UUID saved model id validation (post-migration write paths).
 *
 * @module domain/manager/provider/assert-saved-model-uuid
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { SavedModelIdFormat } from "@/api/model/provider/saved-model-id-format.js";
import type { SavedModel } from "@/api/model/provider/saved-model.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import type { SavedModelRepository } from "../../repo/provider/port/saved-model.port.js";
import { SqliteSavedModelRepository } from "../../repo/provider/impl/sqlite-saved-model.repository.js";

/**
 * saved model UUID 校验（原 SavedModelUuid 对象字面量补成类，登记内部行
 * savedModelUuid）：依赖构造参数改取值属性（对象装配拍板②）——savedModels
 * 仓储按当代连接现造（repos 内部行落地前的过渡口径），无内存状态，与原
 * 单例语义一致。
 */
export class SavedModelUuid {
    /** 已保存模型仓储（按当代连接现造）。 */
    private get savedModels(): SavedModelRepository { return new SqliteSavedModelRepository(CoreInternal.get("conn")); }

    /**
   * Validates UUID format, rejects legacy `provider/vendor` paths, and ensures DB row exists.
   */
    async assert(savedModelId: string): Promise<Result<SavedModel, AppError>> {
        const trimmed = savedModelId.trim();
        if (trimmed.includes("/")) {
            return Result.err(new AppError("PROVIDER_INVALID_SAVED_MODEL_ID", { detail: `Invalid saved model id (legacy path not accepted): ${savedModelId}`, modelId: savedModelId }));
        }
        if (!SavedModelIdFormat.isFormat(trimmed)) {
            return Result.err(new AppError("PROVIDER_INVALID_SAVED_MODEL_ID", { detail: `Invalid saved model id (expected UUID): ${savedModelId}`, modelId: savedModelId }));
        }
        const saved = await this.savedModels.findById(trimmed);
        if (!saved.ok) return Result.err(saved.error);
        if (saved.value == null) {
            return Result.err(new AppError("PROVIDER_INVALID_SAVED_MODEL_ID", { detail: `Saved model not found: ${savedModelId}`, modelId: savedModelId }));
        }
        return Result.ok(saved.value);
    }
}
