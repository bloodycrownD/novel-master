/**
 * 与格式无关的已保存模型 settings 解析。
 *
 * @module domain/model/provider/model-settings-from-json
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { ModelSettings } from "@/api/model/provider/model-settings.js";
import { savedModelSettingsSchema, type ModelSettingsDocument } from "./model-settings.schema.js";

type ModelSettingsError = AppError<"PROVIDER_INVALID_ARGUMENT">;

export const ModelSettingsJson = {
    /**
   * 将 plain JSON 解析并校验为 {@link ModelSettings}（内存恒为 v2）。
   */
    fromJson(raw: unknown): Result<ModelSettings, ModelSettingsError> {
        const parsed = savedModelSettingsSchema.safeParse(raw);
        if (!parsed.success) {
            return Result.err(new AppError("PROVIDER_INVALID_ARGUMENT", { detail: parsed.error.message, issues: parsed.error.issues }));
        }
        return Result.ok(parsed.data);
    },

    /**
   * 将 {@link ModelSettings} 序列化为 v2 JSON 文档。
   */
    toJson(settings: ModelSettings): ModelSettingsDocument {
        return {
            schemaVersion: 2,
            internal: {
                contextWindowTokens: settings.internal.contextWindowTokens,
                tokenCounterMode: settings.internal.tokenCounterMode,
            },
            generation: {
                sampling: settings.generation.sampling,
                thinkingLevel: settings.generation.thinkingLevel,
            },
        };
    },

    /**
   * merge 后 round-trip 校验，确保 patch 结果可持久化。
   *
   * @param settings 合并后的设置。
   *
   * nm-style: keep-public — 「合并结果必须经 toJson→fromJson round-trip 无损」的持久化判据由本方法承载（schema 校验即持久化门槛）；唯一生产调用方 api/service/provider 的 model.service patch 合并链只消费校验结论。
   */
    assertPersistable(settings: ModelSettings): Result<void, ModelSettingsError> {
        const parsed = ModelSettingsJson.fromJson(ModelSettingsJson.toJson(settings));
        return parsed.ok ? Result.ok<void>(undefined) : Result.err(parsed.error);
    },
} as const;
