/**
 * {@link ModelSettings} JSON 文档的 Zod schema。
 *
 * @module domain/model/provider/model-settings.schema
 */

import { z } from "zod";
import { modelSamplingParamsSchema } from "./model-sampling-params.schema.js";

/** 思考强度档位枚举（持久化 canonical）。 */
export const thinkingLevelSchema = z.enum(["off", "low", "medium", "high"]);

const savedModelSamplingSettingsSchema = z.object({ enabled: z.boolean(), params: modelSamplingParamsSchema.optional() }).strict();

/** 文档形态与内存形态同构：扁平三字段。 */
export const savedModelSettingsSchema = z
    .object({ contextWindowTokens: z.number().int().positive(), sampling: savedModelSamplingSettingsSchema, thinkingLevel: thinkingLevelSchema })
    .strict();

export type ModelSettingsDocument = z.infer<typeof savedModelSettingsSchema>;
