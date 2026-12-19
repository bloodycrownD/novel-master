/**
 * 服务商输入校验。
 *
 * @module domain/component/provider/provider-input.validator
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";

export const ProviderInputValidator = {
    /** displayName trim 后非空；空串报 PROVIDER_INVALID_ARGUMENT。 */
    displayName(raw: string, providerId?: string): Result<string, AppError> {
        const trimmed = raw.trim();
        if (trimmed === "") {
            return Result.err(new AppError("PROVIDER_INVALID_ARGUMENT", { descriptor: { key: "error.provider.display_name_required" }, ...(providerId != null ? { providerId } : {}) }));
        }
        return Result.ok(trimmed);
    },
} as const;
