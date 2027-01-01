/**
 * 云端 status.json 文档解析零件（schemaVersion 1 校验）。
 *
 * 无状态结构解析属纯规则，归零件层（rules §五；service-rules 裁决 I）；
 * 类型真源在 `@/api/model/cloud-sync/cloud-sync-status.js`。只读认识的字段，
 * 其余键忽略；结构不符沿 `Result.err` 返回，不抛。
 *
 * @module domain/component/cloud-sync/cloud-sync-status-parser
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Guards } from "@/api/common/util/guards.js";
import type { CloudSyncLock, CloudSyncStatus } from "@/api/model/cloud-sync/cloud-sync-status.js";

/** 可选非空字符串字段：缺省返回 undefined；给了但不是非空 string 报错。 */
function optionalNonEmptyString(source: Record<string, unknown>, key: string, path: string): Result<string | undefined, AppError> {
    const value = source[key];
    if (value === undefined) {
        return Result.ok(undefined);
    }
    if (!Guards.isNonEmptyString(value)) {
        return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: [path, `expected non-empty string`].filter(Boolean).join(": ")}));
    }
    return Result.ok(value);
}

/** status.json 载荷解码：schemaVersion 1，其余只读认识的字段。 */
const cloudSyncStatusSchema = {
    decode(raw: unknown): Result<CloudSyncStatus, AppError> {
        if (!Guards.isRecord(raw)) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `expected object`}));
        }
        if (raw.schemaVersion !== 1) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `schemaVersion: expected 1`}));
        }
        if (typeof raw.rev !== "number" || !Number.isInteger(raw.rev) || raw.rev < 0) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `rev: expected non-negative integer`}));
        }
        const rev = raw.rev;
        const snapshotKey = optionalNonEmptyString(raw, "snapshotKey", "snapshotKey");
        if (!snapshotKey.ok) {
            return Result.err(snapshotKey.error);
        }
        const snapshotSha256 = optionalNonEmptyString(raw, "snapshotSha256", "snapshotSha256");
        if (!snapshotSha256.ok) {
            return Result.err(snapshotSha256.error);
        }
        let snapshotBytes: number | undefined;
        if (raw.snapshotBytes !== undefined) {
            if (typeof raw.snapshotBytes !== "number" || !Number.isInteger(raw.snapshotBytes) || raw.snapshotBytes < 0) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `snapshotBytes: expected non-negative integer`}));
            }
            snapshotBytes = raw.snapshotBytes;
        }
        const uploadedAt = optionalNonEmptyString(raw, "uploadedAt", "uploadedAt");
        if (!uploadedAt.ok) {
            return Result.err(uploadedAt.error);
        }
        const uploadedByDeviceId = optionalNonEmptyString(raw, "uploadedByDeviceId", "uploadedByDeviceId");
        if (!uploadedByDeviceId.ok) {
            return Result.err(uploadedByDeviceId.error);
        }
        let lock: CloudSyncLock | null;
        if (raw.lock === null) {
            lock = null;
        } else if (Guards.isRecord(raw.lock)) {
            const holderDeviceId = raw.lock.holderDeviceId;
            if (!Guards.isNonEmptyString(holderDeviceId)) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `lock.holderDeviceId: expected non-empty string`}));
            }
            const acquiredAt = raw.lock.acquiredAt;
            if (!Guards.isNonEmptyString(acquiredAt)) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `lock.acquiredAt: expected non-empty string`}));
            }
            const expiresAt = raw.lock.expiresAt;
            if (!Guards.isNonEmptyString(expiresAt)) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `lock.expiresAt: expected non-empty string`}));
            }
            lock = { holderDeviceId, acquiredAt, expiresAt };
        } else {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: `lock: expected object | null`}));
        }
        return Result.ok({
            schemaVersion: 1,
            rev,
            ...(snapshotKey.value !== undefined ? { snapshotKey: snapshotKey.value } : {}),
            ...(snapshotSha256.value !== undefined ? { snapshotSha256: snapshotSha256.value } : {}),
            ...(snapshotBytes !== undefined ? { snapshotBytes } : {}),
            ...(uploadedAt.value !== undefined ? { uploadedAt: uploadedAt.value } : {}),
            ...(uploadedByDeviceId.value !== undefined ? { uploadedByDeviceId: uploadedByDeviceId.value } : {}),
            lock,
        });
    },
} as const;

/**
 * status.json 文档解析（schemaVersion 1 校验）。
 */
export const CloudSyncStatusParser = {
    /**
   * 解析并校验 status.json 载荷；失败沿 `Result.err` 返回 `CLOUD_SYNC_INVALID_STATUS`。
   */
    parse(raw: unknown): Result<CloudSyncStatus, AppError> {
        const decoded = cloudSyncStatusSchema.decode(raw);
        if (!decoded.ok) {
            return Result.err(new AppError("CLOUD_SYNC_INVALID_STATUS", { descriptor: { key: "error.cloud_sync.invalid_status.schema_invalid" } }, { cause: decoded.error }));
        }
        return Result.ok(decoded.value);
    },
} as const;
