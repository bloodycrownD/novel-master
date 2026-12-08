/**
 * UUID saved model id validation (post-migration write paths).
 *
 * @module domain/manager/provider/assert-saved-model-uuid
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { SavedModelIdFormat } from "@/api/model/provider/saved-model-id-format.js";
import type { SavedModel } from "@/api/model/provider/saved-model.js";
import type { SavedModelRepository } from "../../repo/provider/port/saved-model.port.js";

export const SavedModelUuid = {
    /**
   * Validates UUID format, rejects legacy `provider/vendor` paths, and ensures DB row exists.
   */
    async assert(savedModelId: string, savedModels: SavedModelRepository): Promise<Result<SavedModel, AppError>> {
        const trimmed = savedModelId.trim();
        if (trimmed.includes("/")) {
            return Result.err(new AppError("PROVIDER_INVALID_SAVED_MODEL_ID", { detail: `Invalid saved model id (legacy path not accepted): ${savedModelId}`, modelId: savedModelId }));
        }
        if (!SavedModelIdFormat.isFormat(trimmed)) {
            return Result.err(new AppError("PROVIDER_INVALID_SAVED_MODEL_ID", { detail: `Invalid saved model id (expected UUID): ${savedModelId}`, modelId: savedModelId }));
        }
        const saved = await savedModels.findById(trimmed);
        if (!saved.ok) return Result.err(saved.error);
        if (saved.value == null) {
            return Result.err(new AppError("PROVIDER_INVALID_SAVED_MODEL_ID", { detail: `Saved model not found: ${savedModelId}`, modelId: savedModelId }));
        }
        return Result.ok(saved.value);
    },
} as const;
