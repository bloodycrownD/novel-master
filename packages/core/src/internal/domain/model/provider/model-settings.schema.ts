/**
 * {@link ModelSettings} JSON 文档的解码器。
 *
 * 只读认识的字段，其余键忽略；结构不符沿 `Result.err` 返回，不抛。
 *
 * @module domain/model/provider/model-settings.schema
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Guards } from "@/api/common/util/guards.js";
import type { ModelSamplingSettings, ThinkingLevel } from "@/api/model/provider/model-settings.js";
import { modelSamplingParamsSchema } from "./model-sampling-params.schema.js";

/** 文档形态与内存形态同构：扁平三字段。 */
export interface ModelSettingsDocument {
    readonly contextWindowTokens: number;
    readonly sampling: ModelSamplingSettings;
    readonly thinkingLevel: ThinkingLevel;
}

/** 思考强度档位枚举（持久化 canonical）。 */
export const thinkingLevelSchema = {
    /** 思考档位解码；`path` 是它在所属文档里的位置，缺省为根。 */
    decode(raw: unknown, path = ""): Result<ThinkingLevel, AppError> {
        if (raw === "off" || raw === "low" || raw === "medium" || raw === "high") {
            return Result.ok(raw);
        }
        return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: [path, `expected ${'"off" | "low" | "medium" | "high"'}`].filter(Boolean).join(": ")}));
    },
} as const;

export const savedModelSettingsSchema = {
    /** 已保存模型 settings 文档解码。 */
    decode(raw: unknown): Result<ModelSettingsDocument, AppError> {
        if (!Guards.isRecord(raw)) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `expected object`}));
        }
        if (typeof raw.contextWindowTokens !== "number" || !Number.isInteger(raw.contextWindowTokens) || raw.contextWindowTokens <= 0) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `contextWindowTokens: expected positive integer`}));
        }
        if (!Guards.isRecord(raw.sampling)) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `sampling: expected object`}));
        }
        if (typeof raw.sampling.enabled !== "boolean") {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `sampling.enabled: expected boolean`}));
        }
        const thinkingLevel = thinkingLevelSchema.decode(raw.thinkingLevel, "thinkingLevel");
        if (!thinkingLevel.ok) {
            return Result.err(thinkingLevel.error);
        }
        let params: ModelSamplingSettings["params"];
        if (raw.sampling.params !== undefined) {
            const decodedParams = modelSamplingParamsSchema.decode(raw.sampling.params, "sampling.params");
            if (!decodedParams.ok) {
                return Result.err(decodedParams.error);
            }
            params = decodedParams.value;
        }
        return Result.ok({
            contextWindowTokens: raw.contextWindowTokens,
            sampling: { enabled: raw.sampling.enabled, ...(params !== undefined ? { params } : {}) },
            thinkingLevel: thinkingLevel.value,
        });
    },
} as const;
