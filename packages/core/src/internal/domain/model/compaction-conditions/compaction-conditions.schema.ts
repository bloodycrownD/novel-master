/**
 * Compaction conditions wire 文档（v4）的解码器。
 *
 * v2/v3 文档由 store 的迁移逻辑转成 v4 后再交给本解码器；只读认识的字段，
 * 其余键忽略；结构不符沿 `Result.err` 返回，不抛。
 *
 * @module domain/model/compaction-conditions/compaction-conditions.schema
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Guards } from "@/api/common/util/guards.js";
import type { CompactionConditions } from "@/api/model/compaction-conditions/compaction-conditions.js";

/** 可选非负整数字段：缺省返回 undefined；给了但不是非负整数报错。 */
function optionalNonNegativeInteger(source: Record<string, unknown>, key: string, path: string): Result<number | undefined, AppError> {
    const value = source[key];
    if (value === undefined) {
        return Result.ok(undefined);
    }
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
        return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: [path, `expected non-negative integer`].filter(Boolean).join(": ")}));
    }
    return Result.ok(value);
}

export const compactionConditionsSchema = {
    decode(raw: unknown): Result<CompactionConditions, AppError> {
        if (!Guards.isRecord(raw)) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `expected object`}));
        }
        if (raw.schemaVersion !== 4) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `schemaVersion: expected 4`}));
        }
        if (typeof raw.enabled !== "boolean") {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `enabled: expected boolean`}));
        }
        let tokenRatio: number | undefined;
        if (raw.tokenRatio !== undefined) {
            if (typeof raw.tokenRatio !== "number" || !Number.isFinite(raw.tokenRatio) || raw.tokenRatio <= 0 || raw.tokenRatio > 1) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `tokenRatio: expected number in (0, 1]`}));
            }
            tokenRatio = raw.tokenRatio;
        }
        const visibleFloor = optionalNonNegativeInteger(raw, "visibleFloor", "visibleFloor");
        if (!visibleFloor.ok) {
            return Result.err(visibleFloor.error);
        }
        const kebabVisibleFloor = optionalNonNegativeInteger(raw, "visible-floor", "visible-floor");
        if (!kebabVisibleFloor.ok) {
            return Result.err(kebabVisibleFloor.error);
        }
        const floor = visibleFloor.value ?? kebabVisibleFloor.value;
        const hideStartDepth = optionalNonNegativeInteger(raw, "hideStartDepth", "hideStartDepth");
        if (!hideStartDepth.ok) {
            return Result.err(hideStartDepth.error);
        }
        const kebabHideStartDepth = optionalNonNegativeInteger(raw, "hide-start-depth", "hide-start-depth");
        if (!kebabHideStartDepth.ok) {
            return Result.err(kebabHideStartDepth.error);
        }
        const depth = hideStartDepth.value ?? kebabHideStartDepth.value;
        if (!raw.enabled || tokenRatio !== undefined || floor !== undefined) {
            return Result.ok({
                schemaVersion: 4,
                enabled: raw.enabled,
                ...(tokenRatio !== undefined ? { tokenRatio } : {}),
                ...(floor !== undefined ? { visibleFloor: floor } : {}),
                ...(depth !== undefined ? { hideStartDepth: depth } : {}),
            });
        }
        return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `enabled: expected tokenRatio or visible-floor when true`}));
    },
} as const;

export { DEFAULT_HIDE_START_DEPTH } from "@/api/model/compaction-conditions/compaction-conditions.js";
