/**
 * Saved model id 的 UUID 格式校验（纯形状判定，无 IO）。
 *
 * 供仓储写路径与 manager 断言共用；DB 行存在性校验在
 * manager 层的 SavedModelUuid.assert（含 repo 读）。
 *
 * @module domain/model/provider/saved-model-id-format
 */

import { z } from "zod";

const uuidSchema = z.string().uuid();

/** Saved model id 格式判定集合。 */
export const SavedModelIdFormat = {
    /** Returns true when `id` matches UUID v4/v7 format (Zod uuid). */
    isFormat(id: string): boolean {
        return uuidSchema.safeParse(id).success;
    },
} as const;
