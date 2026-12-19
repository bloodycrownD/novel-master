/**
 * 已保存模型设置 patch 校验与合并。
 *
 * @module domain/component/provider/model-settings.validator
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { ModelSettings, type ModelSettingsPatch } from "@/api/model/provider/model-settings.js";
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";
import { TokenCounterModePref } from "@/internal/domain/model/tokenizer/read-token-counter-mode-pref.js";
import { ModelSettingsJson } from "@/internal/domain/model/provider/model-settings-from-json.js";

export const ModelSettingsValidator = {
    /** contextWindowTokens 给了就必须是正整数。 */
    contextWindow(savedModelId: string, providerId: string, raw: number | undefined): Result<void, AppError> {
        if (raw != null && (!Number.isInteger(raw) || raw <= 0)) {
            return Result.err(new AppError("PROVIDER_INVALID_ARGUMENT", { detail: "contextWindowTokens must be a positive integer", modelId: savedModelId, providerId }));
        }
        return Result.ok(undefined);
    },

    /** tokenCounterMode 给了就必须是已知模式。 */
    tokenCounterMode(savedModelId: string, providerId: string, raw: TokenizerOverride | undefined): Result<void, AppError> {
        if (raw != null && !TokenCounterModePref.isValid(raw)) {
            return Result.err(new AppError("PROVIDER_INVALID_ARGUMENT", { detail: `Invalid tokenCounterMode: ${raw}`, modelId: savedModelId, providerId }));
        }
        return Result.ok(undefined);
    },

    /** 合并 patch 并走一次 round-trip，确保结果可持久化。 */
    merge(settings: ModelSettings, patch: ModelSettingsPatch): Result<ModelSettings, AppError> {
        const merged = ModelSettings.applyPatch(settings, patch);
        const persistable = ModelSettingsJson.assertPersistable(merged);
        return persistable.ok ? Result.ok(merged) : Result.err(new AppError("PROVIDER_INVALID_ARGUMENT", { detail: persistable.error.message }));
    },
} as const;
