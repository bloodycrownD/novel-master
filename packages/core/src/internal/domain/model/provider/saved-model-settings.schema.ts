/**
 * {@link SavedModelSettings} JSON 文档的 Zod schema（v1 读兼容 + v2 canonical）。
 *
 * @module domain/model/provider/saved-model-settings.schema
 */

import { z } from "zod";
import { TokenCounterModePref } from "@/internal/domain/model/tokenizer/read-token-counter-mode-pref.js";
import { modelSamplingParamsSchema } from "./model-sampling-params.schema.js";
import { SavedModelPreprocess } from "./saved-model-preprocess.js";
import type { SavedModelSettings } from "@/api/model/provider/saved-model-settings.js";

const savedModelSamplingSettingsSchema = z.object({ enabled: z.boolean(), params: modelSamplingParamsSchema.optional() }).strict();

/** 思考强度档位枚举（持久化 canonical）。 */
export const thinkingLevelSchema = z.enum(["off", "low", "medium", "high"]);

/**
 * dev-only：将未发布的 `thinking.enabled` 形态映射为 `thinkingLevel`。
 * 不写入 v1.2.7 用户迁移义务；仅减轻本地 dev 库残留。
 */
const savedModelGenerationObjectSchema = z.object({ sampling: savedModelSamplingSettingsSchema, thinkingLevel: thinkingLevelSchema.default("off") }).strict();

const savedModelGenerationSettingsSchema = z.preprocess(SavedModelPreprocess.migrateLegacyThinkingShape, savedModelGenerationObjectSchema);

// 读取宽容：存量文档里已移除家族（llama3/mistral…）或任何未知值经 parse 归一化
// 为 `auto`，不再走 refine 拒绝——拒绝会让旧库整条设置读不出来。写入侧由
// provider-model.service 的 isValid 补丁校验兜住。
const tokenCounterModeSchema = z.string().default("auto").transform((raw) => TokenCounterModePref.parse(raw));

const savedModelInternalSettingsSchema = z.object({ contextWindowTokens: z.number().int().positive(), tokenCounterMode: tokenCounterModeSchema }).strict();

/** v2 canonical 文档形态（写盘输出）。 */
export const savedModelSettingsV2DocumentSchema = z.object({ schemaVersion: z.literal(2), internal: savedModelInternalSettingsSchema, generation: savedModelGenerationSettingsSchema }).strict();

export type SavedModelSettingsDocument = z.infer<typeof savedModelSettingsV2DocumentSchema>;

/** v1 扁平文档 → v2 内存形态。 */
const savedModelSettingsV1ObjectSchema = z.object({ schemaVersion: z.literal(1), contextWindowTokens: z.number().int().positive(), sampling: savedModelSamplingSettingsSchema, tokenCounterMode: tokenCounterModeSchema }).strict();

const savedModelSettingsV1DocumentSchema = savedModelSettingsV1ObjectSchema.transform(
    (doc): SavedModelSettings => ({
        schemaVersion: 2,
        internal: {
            contextWindowTokens: doc.contextWindowTokens,
            tokenCounterMode: doc.tokenCounterMode,
        },
        generation: {
            sampling: doc.sampling,
            thinkingLevel: "off",
        },
    })
);

const savedModelSettingsV2ToMemorySchema = savedModelSettingsV2DocumentSchema.transform(
    (doc): SavedModelSettings => ({
        schemaVersion: 2,
        internal: doc.internal,
        generation: doc.generation,
    })
);

/** 读盘：接受 v1 或 v2 文档，输出 v2 内存形态。 */
export const savedModelSettingsSchema = z.union([savedModelSettingsV1DocumentSchema, savedModelSettingsV2ToMemorySchema]);
