/**
 * {@link ModelSamplingParams} 的 wire 格式解码器。
 *
 * 只读认识的字段，其余键忽略；结构不符沿 `Result.err` 返回，不抛。
 *
 * @module domain/model/provider/model-sampling-params.schema
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Guards } from "@/api/common/util/guards.js";
import type { ModelSamplingParams } from "@/api/model/provider/model-sampling-params.js";

export const modelSamplingParamsSchema = {
    /** 按 `protocol` 分派的采样参数解码；`path` 是它在所属文档里的位置，缺省为根。 */
    decode(raw: unknown, path = ""): Result<ModelSamplingParams, AppError> {
        const prefix = path === "" ? "" : `${path}.`;
        if (!Guards.isRecord(raw)) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: [path, `expected object`].filter(Boolean).join(": ")}));
        }
        if (raw.protocol !== "openai" && raw.protocol !== "anthropic" && raw.protocol !== "gemini") {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `${prefix}protocol: expected ${'"openai" | "anthropic" | "gemini"'}`}));
        }
        const protocol = raw.protocol;
        if (protocol === "openai") {
            if (!Guards.isRecord(raw.openai)) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `${prefix}openai: expected object`}));
            }
            if (raw.openai.temperature !== undefined && (typeof raw.openai.temperature !== "number" || !Number.isFinite(raw.openai.temperature))) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `${prefix}openai.temperature: expected number`}));
            }
            if (raw.openai.top_p !== undefined && (typeof raw.openai.top_p !== "number" || !Number.isFinite(raw.openai.top_p))) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `${prefix}openai.top_p: expected number`}));
            }
            if (raw.openai.max_tokens !== undefined && (typeof raw.openai.max_tokens !== "number" || !Number.isInteger(raw.openai.max_tokens) || raw.openai.max_tokens <= 0)) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `${prefix}openai.max_tokens: expected positive integer`}));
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
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `${prefix}anthropic: expected object`}));
            }
            if (raw.anthropic.temperature !== undefined && (typeof raw.anthropic.temperature !== "number" || !Number.isFinite(raw.anthropic.temperature))) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `${prefix}anthropic.temperature: expected number`}));
            }
            if (raw.anthropic.top_p !== undefined && (typeof raw.anthropic.top_p !== "number" || !Number.isFinite(raw.anthropic.top_p))) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `${prefix}anthropic.top_p: expected number`}));
            }
            if (raw.anthropic.top_k !== undefined && (typeof raw.anthropic.top_k !== "number" || !Number.isInteger(raw.anthropic.top_k) || raw.anthropic.top_k <= 0)) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `${prefix}anthropic.top_k: expected positive integer`}));
            }
            if (raw.anthropic.max_tokens !== undefined && (typeof raw.anthropic.max_tokens !== "number" || !Number.isInteger(raw.anthropic.max_tokens) || raw.anthropic.max_tokens <= 0)) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `${prefix}anthropic.max_tokens: expected positive integer`}));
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
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `${prefix}gemini: expected object`}));
        }
        if (raw.gemini.temperature !== undefined && (typeof raw.gemini.temperature !== "number" || !Number.isFinite(raw.gemini.temperature))) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `${prefix}gemini.temperature: expected number`}));
        }
        if (raw.gemini.topP !== undefined && (typeof raw.gemini.topP !== "number" || !Number.isFinite(raw.gemini.topP))) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `${prefix}gemini.topP: expected number`}));
        }
        if (raw.gemini.topK !== undefined && (typeof raw.gemini.topK !== "number" || !Number.isInteger(raw.gemini.topK) || raw.gemini.topK <= 0)) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `${prefix}gemini.topK: expected positive integer`}));
        }
        if (raw.gemini.maxOutputTokens !== undefined && (typeof raw.gemini.maxOutputTokens !== "number" || !Number.isInteger(raw.gemini.maxOutputTokens) || raw.gemini.maxOutputTokens <= 0)) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `${prefix}gemini.maxOutputTokens: expected positive integer`}));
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
