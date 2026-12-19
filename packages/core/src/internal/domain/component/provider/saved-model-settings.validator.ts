/**
 * 已保存模型设置 patch 校验与合并。
 *
 * @module domain/component/provider/saved-model-settings.validator
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SavedModelSettings, type SavedModelSettingsPatch } from "@/api/model/provider/saved-model-settings.js";
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";
import { TokenCounterModePref } from "@/internal/domain/model/tokenizer/read-token-counter-mode-pref.js";
import { SavedModelSettingsJson } from "@/internal/domain/model/provider/saved-model-settings-from-json.js";

export const SavedModelSettingsValidator = {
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
    merge(settings: SavedModelSettings, patch: SavedModelSettingsPatch): Result<SavedModelSettings, AppError> {
        const merged = SavedModelSettings.applyPatch(settings, patch);
        const persistable = SavedModelSettingsJson.assertPersistable(merged);
        return persistable.ok ? Result.ok(merged) : Result.err(new AppError("PROVIDER_INVALID_ARGUMENT", { detail: persistable.error.message }));
    },
} as const;
