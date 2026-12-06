/**
 * Provider service 端口契约本体（对外服务接口；数据类型在 domain/model/provider/provider-service-types）。
 *
 * @module service/provider/port/provider.port
 */

import type { LlmProvider } from "@/domain/model/provider/provider.js";
import type { CreateProviderInput, EditProviderPatch, ProviderListItem } from "@/domain/model/provider/provider-service-types.js";
import type { AppError } from "@/errors/app-error.js";
import type { Result } from "@/errors/either.js";

/** 数据类型统一自 model 转出（既有导入路径不变）。 */
export type { CreateProviderInput, EditProviderPatch, ProviderListItem } from "@/domain/model/provider/provider-service-types.js";

export interface ProviderService {
    /** 已知失败走返回值（六期门⑦）：storage 失败收 `Result.err`；未知异常仍抛。 */
    list(): Promise<Result<ProviderListItem[], AppError>>;
    /** 已知失败走返回值（五期门⑦）：NOT_FOUND 收 `Result.err`；未知异常仍抛。 */
    get(id: string): Promise<Result<LlmProvider, AppError>>;
    /** 已知失败走返回值（四期门⑦）：域校验 / 跨资源写失败收 `Result.err`；未知异常仍抛。 */
    create(input: CreateProviderInput): Promise<Result<LlmProvider, AppError>>;
    /** 已知失败走返回值（四期门⑦）。 */
    edit(id: string, patch: EditProviderPatch): Promise<Result<LlmProvider, AppError>>;
    /** 已知失败走返回值（四期门⑦）。 */
    delete(id: string): Promise<Result<void, AppError>>;
}
