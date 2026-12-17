/**
 * KKV 能力契约与结果适配：module 隔离的键值存储读写端口（真源）+「键缺失」
 * 归一成 Optional 语义的适配命名空间。
 *
 * 契约真源住本文件（自 api/model/kkv/kkv.ts 归位：纯逻辑层 api/model 的类型上
 * 不许有返回 Promise 的函数成员；而本端口的消费方横跨 api/common、internal 与
 * api/model，公共层表面守卫②禁止 api/common 引 api/service，唯一全层可达且
 * 不在扫描面的落点就是本文件。实现由 `api/service/kkv` 提供，实例是登记表
 * `kkv` 行）。
 *
 * `KkvService.get` / `delete` 把缺失键表达为 `KKV_NOT_FOUND`；当调用方把缺失
 * 当正常分支（未配置 / 幂等清除）时走 {@link Kkv} 命名空间，避免每端各写一份
 * `AppErrorOps.is(raw.error, "KKV_NOT_FOUND")` 分支。
 *
 * @module common/kkv
 */

import {AppErrorOps, type AppError} from "./errors/app-error.js";
import {Result} from "./errors/either.js";

/**
 * Module-scoped key-value store.
 *
 * @remarks Keys are isolated per module; get/delete on a missing key return
 * `Result.err` with `KKV_NOT_FOUND`（已知失败走返回值，未知异常仍走 throw）。
 */
export interface KkvService {
    listKeys(module: string): Promise<Result<string[], AppError>>;

    get(module: string, key: string): Promise<Result<string, AppError>>;

    set(module: string, key: string, value: string): Promise<Result<void, AppError>>;

    delete(module: string, key: string): Promise<Result<void, AppError>>;
}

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
