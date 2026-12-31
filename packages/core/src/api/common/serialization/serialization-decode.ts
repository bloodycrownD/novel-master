/**
 * 结构解码共用件：各份 wire 格式的手写解码器用它报告「形状不符」。
 *
 * @module api/common/serialization/serialization-decode
 */

import { AppError } from "@/api/common/errors/app-error.js";

export const SerializationDecode = {
    /** 用户内容的结构不符：detail 写成「<路径>: expected <形态>」，路径从文档根起算、用点号分级。 */
    invalid(path: string, expected: string): AppError {
        return new AppError("CONFIG_DECODE_INVALID_SCHEMA", { detail: path === "" ? `expected ${expected}` : `${path}: expected ${expected}` });
    },
} as const;
