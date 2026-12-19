/**
 * Provider 配置管理器：服务商增删改查与它的密钥读写；删除时连同已保存的模型一起清，走同一个事务。
 *
 * @module domain/manager/provider/provider.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Random } from "@/api/common/util/random.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import { LlmProvider, ProviderModel } from "@/api/model/provider/provider.js";
import { BuiltinProviders } from "@/internal/domain/model/provider/builtin-providers.js";
import { ProviderInputValidator } from "@/internal/domain/component/provider/provider-input.validator.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { ProviderChanges } from "@/internal/domain/repository/provider/port/provider.port.js";
import { type CreateProviderInput, type EditProviderPatch, ProviderListItem } from "@/internal/domain/model/provider/provider-service-types.js";

export class ProviderManager extends BaseManager {
    protected readonly row = "providerManager";

    private get providerRepository() { return this.container.get("providerRepository"); }
    private get savedModelRepository() { return this.container.get("savedModelRepository"); }
    private get secretManager() { return this.container.get("secretManager"); }

    async queryAll(): Promise<Result<ProviderListItem[], AppError>> {
        const rows = await this.providerRepository.queryAll();
        if (!rows.ok) {
            return Result.err(rows.error);
        }
        const statuses = await this.queryApiKeyStatuses(rows.value);
        if (!statuses.ok) {
            return Result.err(statuses.error);
        }
        return Result.ok(rows.value.map((provider, index) => new ProviderListItem(provider, statuses.value[index]!)));
    }

    /** 一批服务商各自配没配密钥，顺序同入参：存了密钥，或内置服务商有默认密钥。 */
    private async queryApiKeyStatuses(providers: readonly LlmProvider[]): Promise<Result<("set" | "not set")[], AppError>> {
        const refs = providers.map((provider) => ProviderModel.apiKeyRef(provider.id));
        const found = await this.secretManager.queryByRefs(refs);
        if (!found.ok) {
            return Result.err(found.error);
        }
        return Result.ok(providers.map((provider, index) => {
            const builtinConfigured = provider.builtinKey != null && BuiltinProviders.defaultApiKey(provider.builtinKey) != null;
            return found.value[refs[index]!] != null || builtinConfigured ? ("set" as const) : ("not set" as const);
        }));
    }

    async queryById(id: string): Promise<Result<LlmProvider, AppError>> {
        const found = await this.providerRepository.queryById(id);
        if (!found.ok) {
            return Result.err(found.error);
        }
        if (found.value == null) {
            return Result.err(new AppError("PROVIDER_NOT_FOUND", { detail: `Provider not found: ${id}`, providerId: id }));
        }
        return Result.ok(found.value);
    }

    async insert(input: CreateProviderInput): Promise<Result<LlmProvider, AppError>> {
        return this.transactional(async (self) => {
            const name = ProviderInputValidator.displayName(input.displayName);
            if (!name.ok) {
                return Result.err(name.error);
            }
            const id = Random.uuid();
            const secretRef = input.apiKey ? ProviderModel.apiKeyRef(id) : null;
            const provider = new LlmProvider(id, null, input.protocol, HttpUtil.normalizeBaseUrl(input.baseUrl), name.value, secretRef, input.headers ?? {}, input.bodyParams ?? {}, false, Date.now(), Date.now());
            if (input.apiKey) {
                const written = await self.secretManager.insertByRef(ProviderModel.apiKeyRef(id), input.apiKey);
                if (!written.ok) {
                    return Result.err(written.error);
                }
            }
            const inserted = await self.providerRepository.insert(provider);
            if (!inserted.ok) {
                return Result.err(inserted.error);
            }
            return Result.ok(provider);
        });
    }

    async updateById(id: string, patch: EditProviderPatch): Promise<Result<LlmProvider, AppError>> {
        return this.transactional(async (self) => {
            const got = await self.queryById(id);
            if (!got.ok) {
                return Result.err(got.error);
            }
            const provider = got.value;
            if (provider.isBuiltin && patch.protocol !== undefined) {
                return Result.err(new AppError("PROVIDER_BUILTIN_PROVIDER", { detail: `Cannot change protocol of built-in provider: ${id}`, providerId: id }));
            }
            const displayName = patch.displayName !== undefined ? ProviderInputValidator.displayName(patch.displayName, id) : Result.ok(provider.displayName);
            if (!displayName.ok) {
                return Result.err(displayName.error);
            }
            let secretRef = provider.secretRef;
            if (patch.apiKey === "") {
                secretRef = null;
            } else if (patch.apiKey != null) {
                secretRef = ProviderModel.apiKeyRef(id);
            }
            const updated = new LlmProvider(id, provider.builtinKey, patch.protocol ?? provider.protocol, patch.baseUrl ? HttpUtil.normalizeBaseUrl(patch.baseUrl) : provider.baseUrl, displayName.value, secretRef, patch.headers ?? provider.headers, patch.bodyParams ?? provider.bodyParams, provider.isBuiltin, provider.createdAtMs, Date.now());
            if (patch.apiKey === "") {
                const cleared = await self.secretManager.deleteByRefs([ProviderModel.apiKeyRef(id)]);
                if (!cleared.ok) {
                    return Result.err(cleared.error);
                }
            } else if (patch.apiKey != null) {
                const written = await self.secretManager.insertByRef(ProviderModel.apiKeyRef(id), patch.apiKey);
                if (!written.ok) {
                    return Result.err(written.error);
                }
            }
            const stored = await self.providerRepository.updateById(id, new ProviderChanges(updated.protocol, updated.baseUrl, updated.displayName, updated.secretRef, updated.headers, updated.bodyParams, updated.updatedAtMs));
            if (!stored.ok) {
                return Result.err(stored.error);
            }
            return Result.ok(updated);
        });
    }

    /** 读这个服务商已保存的密钥明文；没保存返回 null。 */
    async queryApiKeyByProviderId(id: string): Promise<Result<string | null, AppError>> {
        const provider = await this.queryById(id);
        if (!provider.ok) {
            return Result.err(provider.error);
        }
        return this.secretManager.queryByRef(ProviderModel.apiKeyRef(id));
    }

    async deleteById(id: string): Promise<Result<void, AppError>> {
        return this.transactional(async (self) => {
            const got = await self.queryById(id);
            if (!got.ok) {
                return Result.err(got.error);
            }
            if (got.value.isBuiltin) {
                return Result.err(new AppError("PROVIDER_BUILTIN_PROVIDER", { detail: `Cannot delete built-in provider: ${id}`, providerId: id }));
            }
            const deletedModels = await self.savedModelRepository.deleteByProviderId(id);
            if (!deletedModels.ok) {
                return Result.err(deletedModels.error);
            }
            const deleted = await self.providerRepository.deleteById(id);
            if (!deleted.ok) {
                return Result.err(deleted.error);
            }
            const deletedKey = await self.secretManager.deleteByRefs([ProviderModel.apiKeyRef(id)]);
            if (!deletedKey.ok) {
                return Result.err(deletedKey.error);
            }
            return Result.ok(undefined);
        });
    }
}
