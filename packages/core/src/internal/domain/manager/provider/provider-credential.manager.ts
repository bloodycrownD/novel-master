/**
 * Provider 密钥的读写：明文交给密钥管理器，由它加密后存进 secret 表。
 *
 * @module domain/manager/provider/provider-credential
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { LlmProvider, ProviderModel } from "@/api/model/provider/provider.js";
import { BuiltinProviders } from "@/internal/domain/model/provider/builtin-providers.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

type CredentialProvider = Pick<LlmProvider, "id" | "secretRef" | "builtinKey">;

export class ProviderCredentialManager extends BaseManager {
    protected readonly row = "providerCredentialManager";

    private get secretManager() { return this.container.get("secretManager"); }

    /** 一批服务商各自配没配密钥，顺序同入参：存了密钥，或内置服务商有默认密钥。 */
    async queryStatusByProviders(providers: readonly CredentialProvider[]): Promise<Result<("set" | "not set")[], AppError>> {
        const refs = providers.map((provider) => ProviderModel.resolveApiKeySecretRef(provider));
        const found = await this.secretManager.queryByRefs(refs);
        if (!found.ok) {
            return Result.err(found.error);
        }
        return Result.ok(providers.map((provider, index) => {
            const builtinConfigured = provider.builtinKey != null && BuiltinProviders.defaultApiKey(provider.builtinKey) != null;
            return found.value[refs[index]!] != null || builtinConfigured ? ("set" as const) : ("not set" as const);
        }));
    }

    /** 读一个服务商已保存的密钥明文；没保存返回 null。 */
    async queryByProvider(provider: CredentialProvider): Promise<Result<string | null, AppError>> {
        return this.secretManager.queryByRef(ProviderModel.resolveApiKeySecretRef(provider));
    }

    async insertByProvider(provider: CredentialProvider, apiKey: string): Promise<Result<void, AppError>> {
        return this.secretManager.insertByRef(ProviderModel.resolveApiKeySecretRef(provider), apiKey);
    }

    /** 删一个服务商的密钥；没存的也当成功。 */
    async deleteByProvider(provider: CredentialProvider): Promise<Result<void, AppError>> {
        const deleted = await this.secretManager.deleteByRefs([ProviderModel.resolveApiKeySecretRef(provider)]);
        if (!deleted.ok) {
            return Result.err(deleted.error);
        }
        return Result.ok(undefined);
    }
}
