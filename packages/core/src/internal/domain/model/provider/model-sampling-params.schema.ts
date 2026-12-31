/**
 * {@link ModelSamplingParams} 的 wire 格式解码器。
 *
 * 只读认识的字段，其余键忽略；结构不符沿 `Result.err` 返回，不抛。
 *
 * @module domain/model/provider/model-sampling-params.schema
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SerializationDecode } from "@/api/common/serialization/serialization-decode.js";
import { Guards } from "@/api/common/util/guards.js";
import type { ModelSamplingParams } from "@/api/model/provider/model-sampling-params.js";

export const modelSamplingParamsSchema = {
    /** 按 `protocol` 分派的采样参数解码；`path` 是它在所属文档里的位置，缺省为根。 */
    decode(raw: unknown, path = ""): Result<ModelSamplingParams, AppError> {
        const prefix = path === "" ? "" : `${path}.`;
        if (!Guards.isRecord(raw)) {
            return Result.err(SerializationDecode.invalid(path, "object"));
        }
        if (raw.protocol !== "openai" && raw.protocol !== "anthropic" && raw.protocol !== "gemini") {
            return Result.err(SerializationDecode.invalid(`${prefix}protocol`, '"openai" | "anthropic" | "gemini"'));
        }
        const protocol = raw.protocol;
        if (protocol === "openai") {
            if (!Guards.isRecord(raw.openai)) {
                return Result.err(SerializationDecode.invalid(`${prefix}openai`, "object"));
            }
            if (raw.openai.temperature !== undefined && (typeof raw.openai.temperature !== "number" || !Number.isFinite(raw.openai.temperature))) {
                return Result.err(SerializationDecode.invalid(`${prefix}openai.temperature`, "number"));
            }
            if (raw.openai.top_p !== undefined && (typeof raw.openai.top_p !== "number" || !Number.isFinite(raw.openai.top_p))) {
                return Result.err(SerializationDecode.invalid(`${prefix}openai.top_p`, "number"));
            }
            if (raw.openai.max_tokens !== undefined && (typeof raw.openai.max_tokens !== "number" || !Number.isInteger(raw.openai.max_tokens) || raw.openai.max_tokens <= 0)) {
                return Result.err(SerializationDecode.invalid(`${prefix}openai.max_tokens`, "positive integer"));
            }
            return Result.ok({
                protocol: "openai",
                openai: {
                    ...(raw.openai.temperature !== undefined ? { temperature: raw.openai.temperature } : {}),
                    ...(raw.openai.top_p !== undefined ? { top_p: raw.openai.top_p } : {}),
                    ...(raw.openai.max_tokens !== undefined ? { max_tokens: raw.openai.max_tokens } : {}),
                },
            });
        }
        if (protocol === "anthropic") {
            if (!Guards.isRecord(raw.anthropic)) {
                return Result.err(SerializationDecode.invalid(`${prefix}anthropic`, "object"));
            }
            if (raw.anthropic.temperature !== undefined && (typeof raw.anthropic.temperature !== "number" || !Number.isFinite(raw.anthropic.temperature))) {
                return Result.err(SerializationDecode.invalid(`${prefix}anthropic.temperature`, "number"));
            }
            if (raw.anthropic.top_p !== undefined && (typeof raw.anthropic.top_p !== "number" || !Number.isFinite(raw.anthropic.top_p))) {
                return Result.err(SerializationDecode.invalid(`${prefix}anthropic.top_p`, "number"));
            }
            if (raw.anthropic.top_k !== undefined && (typeof raw.anthropic.top_k !== "number" || !Number.isInteger(raw.anthropic.top_k) || raw.anthropic.top_k <= 0)) {
                return Result.err(SerializationDecode.invalid(`${prefix}anthropic.top_k`, "positive integer"));
            }
            if (raw.anthropic.max_tokens !== undefined && (typeof raw.anthropic.max_tokens !== "number" || !Number.isInteger(raw.anthropic.max_tokens) || raw.anthropic.max_tokens <= 0)) {
                return Result.err(SerializationDecode.invalid(`${prefix}anthropic.max_tokens`, "positive integer"));
            }
            return Result.ok({
                protocol: "anthropic",
                anthropic: {
                    ...(raw.anthropic.temperature !== undefined ? { temperature: raw.anthropic.temperature } : {}),
                    ...(raw.anthropic.top_p !== undefined ? { top_p: raw.anthropic.top_p } : {}),
                    ...(raw.anthropic.top_k !== undefined ? { top_k: raw.anthropic.top_k } : {}),
                    ...(raw.anthropic.max_tokens !== undefined ? { max_tokens: raw.anthropic.max_tokens } : {}),
                },
            });
        }
        if (!Guards.isRecord(raw.gemini)) {
            return Result.err(SerializationDecode.invalid(`${prefix}gemini`, "object"));
        }
        if (raw.gemini.temperature !== undefined && (typeof raw.gemini.temperature !== "number" || !Number.isFinite(raw.gemini.temperature))) {
            return Result.err(SerializationDecode.invalid(`${prefix}gemini.temperature`, "number"));
        }
        if (raw.gemini.topP !== undefined && (typeof raw.gemini.topP !== "number" || !Number.isFinite(raw.gemini.topP))) {
            return Result.err(SerializationDecode.invalid(`${prefix}gemini.topP`, "number"));
        }
        if (raw.gemini.topK !== undefined && (typeof raw.gemini.topK !== "number" || !Number.isInteger(raw.gemini.topK) || raw.gemini.topK <= 0)) {
            return Result.err(SerializationDecode.invalid(`${prefix}gemini.topK`, "positive integer"));
        }
        if (raw.gemini.maxOutputTokens !== undefined && (typeof raw.gemini.maxOutputTokens !== "number" || !Number.isInteger(raw.gemini.maxOutputTokens) || raw.gemini.maxOutputTokens <= 0)) {
            return Result.err(SerializationDecode.invalid(`${prefix}gemini.maxOutputTokens`, "positive integer"));
        }
        return Result.ok({
            protocol: "gemini",
            gemini: {
                ...(raw.gemini.temperature !== undefined ? { temperature: raw.gemini.temperature } : {}),
                ...(raw.gemini.topP !== undefined ? { topP: raw.gemini.topP } : {}),
                ...(raw.gemini.topK !== undefined ? { topK: raw.gemini.topK } : {}),
                ...(raw.gemini.maxOutputTokens !== undefined ? { maxOutputTokens: raw.gemini.maxOutputTokens } : {}),
            },
        });
    },
} as const;
