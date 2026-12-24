/**
 * 工具调用参数：厂商给的是一段 JSON 文本，这里解析成对象。
 *
 * @module api/common/net/tool-arguments
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Json } from "@/api/common/util/json.js";

export const ToolArguments = {
    /** 空串当作没给参数（空对象）；不是合法的 JSON 对象时返回失败，不抛错。 */
    parse(raw: string): Result<Record<string, unknown>, AppError> {
        if (raw !== "") {
            const parsed = Json.parseObject(raw);
            if (!parsed.ok) {
                return Result.err(new AppError("PROVIDER_INVALID_TOOL_ARGUMENTS", { detail: `工具调用参数不是合法的 JSON 对象：${parsed.error.message}` }));
            }
            return Result.ok(parsed.value);
        }
        return Result.ok({});
    },
} as const;
