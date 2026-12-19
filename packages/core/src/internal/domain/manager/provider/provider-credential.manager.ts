/**
 * Provider 密钥存储读写（SKSP 密钥库）。
 *
 * @module domain/manager/provider/provider-credential.manager
 */

import type { SecretStore } from "@/api/driver/sksp.js";
import type { LlmProvider } from "@/api/model/provider/provider.js";
import { ProviderModel } from "@/api/model/provider/provider.js";
import { BuiltinProviders } from "@/internal/domain/model/provider/builtin-providers.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

export class ProviderCredentialManager extends BaseManager {
    protected readonly row = "providerCredentialManager";

    private get secretStore(): SecretStore { return this.container.get("compositeSecretStore"); }

    /** 是否已配置：密钥库存了 key，或内置服务商有默认 key。 */
    async queryStatusByProvider(provider: Pick<LlmProvider, "id" | "secretRef" | "builtinKey">): Promise<"set" | "not set"> {
        const stored = await this.secretStore.has(ProviderModel.resolveApiKeySecretRef(provider));
        const builtinConfigured = provider.builtinKey != null && BuiltinProviders.defaultApiKey(provider.builtinKey) != null;
        return stored || builtinConfigured ? "set" : "not set";
    }

    /** 读 ref 下的密钥值；没有返回 null。 */
    async queryByRef(ref: string): Promise<string | null> {
        return this.secretStore.get(ref);
    }

    async writeByRef(ref: string, value: string): Promise<void> {
        await this.secretStore.set(ref, value);
    }

    /** 有就删，没有也视为成功。 */
    async deleteByRef(ref: string): Promise<void> {
        if (await this.secretStore.has(ref)) {
            await this.secretStore.delete(ref);
        }
    }
}
