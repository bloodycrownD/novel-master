/**
 * KKV 结果适配命名空间：端口契约本体住 `api/service/kkv/port/kkv.port.ts`，
 * 本文件保留 {@link Kkv} 适配命名空间并再转出 `KkvService` 类型（api/common
 * 不能引 api/service，公共入口经本文件转出）。
 *
 * `KkvService.get` / `delete` 把缺失键表达为 `KKV_NOT_FOUND`；当调用方把缺失
 * 当正常分支（未配置 / 幂等清除）时走 {@link Kkv} 命名空间，避免每端各写一份
 * `AppErrorOps.is(raw.error, "KKV_NOT_FOUND")` 分支。
 *
 * @module api/model/kkv/kkv
 */

import { AppErrorOps, type AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { KkvService } from "@/api/service/kkv/port/kkv.port.js";

export type { KkvService };

export const Kkv = {
    /** 读值：`KKV_NOT_FOUND` 归一为 `undefined`（Ok），其余失败沿 `Result.err` 原样接力。 */
    getOptional: async (kkv: KkvService, module: string, key: string): Promise<Result<string | undefined, AppError>> => {
        const raw = await kkv.get(module, key);
        if (raw.ok) return raw;
        return AppErrorOps.is(raw.error, "KKV_NOT_FOUND") ? Result.ok(undefined) : raw;
    },

    /** 删除：`KKV_NOT_FOUND` 归一为成功（幂等清除），其余失败沿 `Result.err` 原样接力。 */
    deleteIfPresent: async (kkv: KkvService, module: string, key: string): Promise<Result<void, AppError>> => {
        const deleted = await kkv.delete(module, key);
        return deleted.ok || AppErrorOps.is(deleted.error, "KKV_NOT_FOUND") ? Result.ok(undefined) : deleted;
    },

    /** 写值：值 JSON 序列化（domain 侧「KKV + JSON 写」把手的通用内核，读侧配 getOptional 后自行 parse）。 */
    setJson: (kkv: KkvService, module: string, key: string, value: object): Promise<Result<void, AppError>> => kkv.set(module, key, JSON.stringify(value)),

    /** 解析 KKV 布尔线格式 `"true"` / `"false"`；其余 → `null`（调用方自带错误码与文案）。 */
    parseBoolean: (value: string): boolean | null => {
        if (value === "true") return true;
        if (value === "false") return false;
        return null;
    },

    /** 布尔 → KKV 线格式（对称于 {@link parseBoolean}）。 */
    formatBoolean: (value: boolean): "true" | "false" => (value ? "true" : "false"),
} as const;
