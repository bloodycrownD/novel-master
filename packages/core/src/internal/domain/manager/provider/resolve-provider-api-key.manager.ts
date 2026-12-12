/**
 * 解析有效的 provider API key（SKSP 覆盖，再回落到内置默认）。
 *
 * @module domain/manager/provider/resolve-provider-api-key
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { ProviderModel, type LlmProvider } from "@/api/model/provider/provider.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import type { SecretStore } from "@/internal/domain/model/sksp/secret-store.js";
import { BuiltinProviders } from "../../model/provider/builtin-providers.js";

type ProviderApiKeyError = AppError<"PROVIDER_API_KEY_NOT_SET">;

/**
 * provider API key 解析（原 ProviderApiKey 对象字面量补成类，登记内部行
 * providerApiKey）：依赖构造参数改取值属性（对象装配拍板②）——secretStore 行
 * 在用的时候才取，无内存状态，与原单例语义一致。
 */
export class ProviderApiKey {
    /** 密钥库（secretStore 行）。 */
    private get secretStore(): SecretStore { return CoreInternal.get("secretStore"); }

    /**
   * 返回 SKSP 存储的密钥，否则按 builtin_key 取内置默认。
   */
    async resolve(provider: Pick<LlmProvider, "id" | "secretRef" | "builtinKey">): Promise<Result<string, ProviderApiKeyError>> {
        const ref = ProviderModel.resolveApiKeySecretRef(provider);
        const stored = await this.secretStore.get(ref);
        if (stored != null && stored !== "") {
            return Result.ok(stored);
        }
        const fallback = provider.builtinKey != null ? BuiltinProviders.defaultApiKey(provider.builtinKey) : undefined;
        if (fallback != null && fallback !== "") {
            return Result.ok(fallback);
        }
        return Result.err(new AppError("PROVIDER_API_KEY_NOT_SET", { detail: `API key not set for provider ${provider.id}. Configure it in provider settings.`, providerId: provider.id }));
    }
}
