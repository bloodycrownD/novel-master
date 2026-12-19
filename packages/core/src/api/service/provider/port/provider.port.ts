/**
 * Provider 域对外服务端口契约（原 service/provider/port.ts 拆分落位）。
 *
 * @module api/service/provider/port/provider.port
 */

import type { CreateProviderInput, EditProviderPatch, ProviderListItem } from "@/internal/domain/model/provider/provider-service-types.js";
import type { LlmProvider } from "@/api/model/provider/provider.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/** 数据类型统一自 model 转出（既有导入路径不变）。 */
export type { CreateProviderInput, EditProviderPatch, ProviderListItem } from "@/internal/domain/model/provider/provider-service-types.js";

export interface ProviderService {
    /** 列出全部服务商；没有的时候返回空数组。 */
    queryAll(): Promise<Result<ProviderListItem[], AppError>>;

    /** 按编号取一个服务商；没有这一行时报找不到。 */
    queryById(id: string): Promise<Result<LlmProvider, AppError>>;

    /** 新增一个服务商。 */
    insert(input: CreateProviderInput): Promise<Result<LlmProvider, AppError>>;

    /** 改一个服务商；id 指明改哪一个，其余字段只有传了值才写。返回改到的行数。 */
    update(patch: EditProviderPatch): Promise<Result<number, AppError>>;

    /** 删一个服务商，它下面的模型一并删掉。 */
    deleteById(id: string): Promise<Result<void, AppError>>;

    queryApiKeyByProviderId(id: string): Promise<Result<string | null, AppError>>;
}
