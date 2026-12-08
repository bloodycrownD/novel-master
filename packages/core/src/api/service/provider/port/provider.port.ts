/**
 * Provider 域对外服务端口契约（原 service/provider/port.ts 拆分落位）。
 *
 * @module api/service/provider/port/provider.port
 */

import type { CreateProviderInput, EditProviderPatch, ProviderListItem } from "@/internal/domain/model/provider/provider-service-types.js";
import type { LlmProvider } from "@/api/model/provider/provider.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";

/** 数据类型统一自 model 转出（既有导入路径不变）。 */
export type { CreateProviderInput, EditProviderPatch, ProviderListItem } from "@/internal/domain/model/provider/provider-service-types.js";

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
