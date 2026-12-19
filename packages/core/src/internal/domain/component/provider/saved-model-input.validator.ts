/**
 * 已保存模型输入校验。
 *
 * @module domain/component/provider/saved-model-input.validator
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";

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

} as const;
