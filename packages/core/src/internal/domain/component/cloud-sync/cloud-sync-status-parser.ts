/**
 * 云端 status.json 文档解析零件（schemaVersion 1 校验）。
 *
 * 无状态 zod 解析属纯规则，归零件层（rules §五；service-rules 裁决 I）；
 * 类型真源在 `@/api/model/cloud-sync/cloud-sync-status.js`。
 *
 * @module domain/component/cloud-sync/cloud-sync-status-parser
 */

import { z } from "zod";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { CloudSyncStatus } from "@/api/model/cloud-sync/cloud-sync-status.js";

const lockSchema = z.object({ holderDeviceId: z.string().min(1), acquiredAt: z.string().min(1), expiresAt: z.string().min(1) }).strict();

const cloudSyncStatusShape = {
    schemaVersion: z.literal(1),
    rev: z.number().int().nonnegative(),
    snapshotKey: z.string().min(1).optional(),
    snapshotSha256: z.string().min(1).optional(),
    snapshotBytes: z.number().int().nonnegative().optional(),
    uploadedAt: z.string().min(1).optional(),
    uploadedByDeviceId: z.string().min(1).optional(),
    lock: z.union([lockSchema, z.null()]),
};

const cloudSyncStatusSchema = z.object(cloudSyncStatusShape).strict();

/**
 * status.json 文档解析（schemaVersion 1 校验）。
 */
export const CloudSyncStatusParser = {
    /**
   * 解析并校验 status.json 载荷；失败沿 `Result.err` 返回 `CLOUD_SYNC_INVALID_STATUS`。
   */
    parse(raw: unknown): Result<CloudSyncStatus, AppError> {
        const result = cloudSyncStatusSchema.safeParse(raw);
        if (!result.success) {
            return Result.err(new AppError("CLOUD_SYNC_INVALID_STATUS", { descriptor: { key: "error.cloud_sync.invalid_status.schema_invalid" } }, { cause: result.error }));
        }
        return Result.ok(result.data);
    },
} as const;
