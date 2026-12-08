/**
 * 解析有效的 provider API key（SKSP 覆盖，再回落到内置默认）。
 *
 * @module domain/manager/provider/resolve-provider-api-key
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { ProviderModel, type LlmProvider } from "@/api/model/provider/provider.js";
import type { SecretStore } from "@/internal/domain/model/sksp/secret-store.js";
import { BuiltinProviders } from "../../model/provider/builtin-providers.js";

type ProviderApiKeyError = AppError<"PROVIDER_API_KEY_NOT_SET">;

export const ProviderApiKey = {
    /**
   * 返回 SKSP 存储的密钥，否则按 builtin_key 取内置默认。
   */
    async resolve(provider: Pick<LlmProvider, "id" | "secretRef" | "builtinKey">, secretStore: SecretStore): Promise<Result<string, ProviderApiKeyError>> {
        const ref = ProviderModel.resolveApiKeySecretRef(provider);
        const stored = await secretStore.get(ref);
        if (stored != null && stored !== "") {
            return Result.ok(stored);
        }
        const fallback = provider.builtinKey != null ? BuiltinProviders.defaultApiKey(provider.builtinKey) : undefined;
        if (fallback != null && fallback !== "") {
            return Result.ok(fallback);
        }
        return Result.err(new AppError("PROVIDER_API_KEY_NOT_SET", { detail: `API key not set for provider ${provider.id}. Configure it in provider settings.`, providerId: provider.id }));
    },
} as const;
