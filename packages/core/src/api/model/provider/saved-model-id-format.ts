/**
 * Saved model id 的 UUID 格式校验（纯形状判定，无 IO）。
 *
 * 存「当前模型」指针时和两端的智能体编辑表单用它做形状判定；模型行在不在，由读库的结果说话。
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
