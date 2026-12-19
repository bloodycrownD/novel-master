/**
 * 已保存模型输入校验。
 *
 * @module domain/component/provider/saved-model-input.validator
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SavedModelIdFormat } from "@/api/model/provider/saved-model-id-format.js";
import type { SavedModel } from "@/api/model/provider/saved-model.js";

export const SavedModelInputValidator = {
    /** 改名输入：undefined 保持原名，null 或 trim 后为空报 PROVIDER_INVALID_MODEL_NAME。 */
    updatedModelName(savedModelId: string, raw: string | null | undefined, current: string): Result<string, AppError> {
        if (raw !== undefined) {
            const trimmed = raw === null ? "" : raw.trim();
            if (trimmed !== "") {
                return Result.ok(trimmed);
            }
            return Result.err(new AppError("PROVIDER_INVALID_MODEL_NAME", { detail: "modelName must not be empty", modelId: savedModelId }));
        }
        return Result.ok(current);
    },

    /** saved model id 形状校验：拒绝旧路径形态与非法 UUID；返回 trim 后的 id。 */
    idFormat(savedModelId: string): Result<string, AppError> {
        const trimmed = savedModelId.trim();
        if (trimmed.includes("/") || !SavedModelIdFormat.isFormat(trimmed)) {
            let detail: string;
            if (trimmed.includes("/")) {
                detail = `Invalid saved model id (legacy path not accepted): ${savedModelId}`;
            } else {
                detail = `Invalid saved model id (expected UUID): ${savedModelId}`;
            }
            return Result.err(new AppError("PROVIDER_INVALID_SAVED_MODEL_ID", { detail, modelId: savedModelId }));
        }
        return Result.ok(trimmed);
    },

    /** 读出的模型必须存在，不存在报 PROVIDER_INVALID_SAVED_MODEL_ID。 */
    required(savedModelId: string, saved: SavedModel | null): Result<SavedModel, AppError> {
        if (saved != null) {
            return Result.ok(saved);
        }
        return Result.err(new AppError("PROVIDER_INVALID_SAVED_MODEL_ID", { detail: `Saved model not found: ${savedModelId}`, modelId: savedModelId }));
    },
} as const;
