/**
 * Saved model id 的 UUID 格式校验（纯形状判定，无 IO）。
 *
 * 存「当前模型」指针时和两端的智能体编辑表单用它做形状判定；模型行在不在，由读库的结果说话。
 *
 * @module domain/model/provider/model-id-format
 */

import { Guards } from "@/api/common/util/guards.js";

/** Saved model id 格式判定集合。 */
export const ModelIdFormat = {
    /** Returns true when `id` matches the UUID text shape (8-4-4-4-12 hex, case-insensitive). */
    isFormat(id: string): boolean {
        return Guards.isUuid(id);
    },
} as const;
