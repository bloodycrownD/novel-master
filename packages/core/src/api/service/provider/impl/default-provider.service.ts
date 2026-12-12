/**
 * Provider 域服务门面（service-rules §5.2 裁决⑥：装配链原直接产出
 * {@link ProviderManager} 实例，违反「工厂只返回服务接口」；本类持有管理器
 * 逐成员一行转调 {@link ProviderService} 端口，工厂交付门面实例，管理器
 * 继续供核心内部链直用）。
 *
 * 对象装配（拍板②③）：管理器不再走构造参数——登记表 providers 行体
 * `() => new DefaultProviderService()`，依赖在类内经取值属性取；管理器与
 * 三个仓储均无内存状态，每次现取（与原 providerBundle 行的每代装配一致）。
 *
 * @module service/provider/impl/default-provider.service
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { LlmProvider } from "@/api/model/provider/provider.js";
import type { CreateProviderInput, EditProviderPatch, ProviderListItem } from "@/internal/domain/model/provider/provider-service-types.js";
import { ProviderManager } from "@/internal/domain/manager/provider/provider.manager.js";
import type { ProviderService } from "../port/provider.port.js";

/** Provider 配置服务门面：逐方法转调 {@link ProviderManager}（管理器已无参，依赖在其类内取值属性自取）。 */
export class DefaultProviderService implements ProviderService {
    private get manager(): ProviderManager {
        return new ProviderManager();
    }

    list(): Promise<Result<ProviderListItem[], AppError>> {
        return this.manager.list();
    }

    get(id: string): Promise<Result<LlmProvider, AppError>> {
        return this.manager.get(id);
    }

    create(input: CreateProviderInput): Promise<Result<LlmProvider, AppError>> {
        return this.manager.create(input);
    }

    edit(id: string, patch: EditProviderPatch): Promise<Result<LlmProvider, AppError>> {
        return this.manager.edit(id, patch);
    }

    delete(id: string): Promise<Result<void, AppError>> {
        return this.manager.delete(id);
    }
}
