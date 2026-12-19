/**
 * 解析有效的 provider API key（secret 表里的值，再回落到内置默认）。
 *
 * @module domain/manager/provider/resolve-provider-api-key
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { ProviderModel, type LlmProvider } from "@/api/model/provider/provider.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { BuiltinProviders } from "../../model/provider/builtin-providers.js";

type ProviderApiKeyError = AppError<"PROVIDER_API_KEY_NOT_SET">;

/**
 * provider API key 解析：先读已保存的密钥，没有再按 builtin_key 取内置默认。
 * 登记为内部行 providerApiKey，依赖在用的时候才取。
 */
export class ProviderApiKey {
    private get secretManager() { return CoreContainer.get("secretManager"); }

    /**
   * 返回 secret 表 存储的密钥，否则按 builtin_key 取内置默认。
   */
    async resolve(provider: Pick<LlmProvider, "id" | "secretRef" | "builtinKey">): Promise<Result<string, ProviderApiKeyError>> {
        const ref = ProviderModel.resolveApiKeySecretRef(provider);
        const found = await this.secretManager.queryByRef(ref);
        if (found.ok) {
            const stored = found.value;
            if (stored != null && stored !== "") {
                return Result.ok(stored);
            }
            const fallback = provider.builtinKey != null ? BuiltinProviders.defaultApiKey(provider.builtinKey) : undefined;
            if (fallback != null && fallback !== "") {
                return Result.ok(fallback);
            }
        }
        return Result.err(new AppError("PROVIDER_API_KEY_NOT_SET", { detail: `API key not set for provider ${provider.id}. Configure it in provider settings.`, providerId: provider.id }));
    }
}
