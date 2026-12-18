/**
 * 工具上下文能力未装配 → TOOL_FAILED 守卫（skill / task / search 三处同构收敛）。
 *
 * 装配点不注入某能力（权限摘除、CLI 缺依赖、旧测试 mock）时，工具 run 里
 * `ctx.<能力>` 为 undefined，经本守卫产出统一的 TOOL_FAILED；错误码与文案
 * 逐字透传调用方，search 的 cause 经 opts 传入、log.warn 留在调用方体内。
 *
 * @module domain/component/tool/tool-wiring-guard
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";

/** 工具接线守卫集合。 */
export const ToolWiring = {
    /** `value == null` 即 TOOL_FAILED；成功分支原值带回（类型收窄到 T）。 */
    requireContext<T>(value: T | null | undefined, toolName: string, detail: string, opts?: { cause?: Error }): Result<T, AppError> {
        if (value == null) {
            return Result.err(new AppError("TOOL_FAILED", { toolName, detail, ...(opts?.cause != null ? { cause: opts.cause } : {}) }));
        }
        return Result.ok(value);
    },
} as const;
