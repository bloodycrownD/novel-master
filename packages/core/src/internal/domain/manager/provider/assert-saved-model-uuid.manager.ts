/**
 * saved model UUID 校验：格式合法且行存在。
 *
 * @module domain/manager/provider/assert-saved-model-uuid
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SavedModelIdFormat } from "@/api/model/provider/saved-model-id-format.js";
import type { SavedModel } from "@/api/model/provider/saved-model.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { SqliteSavedModelRepository } from "../../repository/provider/impl/sqlite-saved-model.repository.js";

export class SavedModelUuid {
    private get repos() { return CoreContainer.get("repositoryManager"); }

    /** 校验 UUID 格式、拒绝旧 `provider/vendor` 路径形态，并确认数据库行存在。 */
    async assert(savedModelId: string): Promise<Result<SavedModel, AppError>> {
        const trimmed = savedModelId.trim();
        if (trimmed.includes("/")) {
            return Result.err(new AppError("PROVIDER_INVALID_SAVED_MODEL_ID", { detail: `Invalid saved model id (legacy path not accepted): ${savedModelId}`, modelId: savedModelId }));
        }
        if (!SavedModelIdFormat.isFormat(trimmed)) {
            return Result.err(new AppError("PROVIDER_INVALID_SAVED_MODEL_ID", { detail: `Invalid saved model id (expected UUID): ${savedModelId}`, modelId: savedModelId }));
        }
        const saved = await this.repos.get(SqliteSavedModelRepository).queryById(trimmed);
        if (!saved.ok) {
            return Result.err(saved.error);
        }
        if (saved.value == null) {
            return Result.err(new AppError("PROVIDER_INVALID_SAVED_MODEL_ID", { detail: `Saved model not found: ${savedModelId}`, modelId: savedModelId }));
        }
        return Result.ok(saved.value);
    }
}
