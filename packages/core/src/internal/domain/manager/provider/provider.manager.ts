/**
 * Provider 配置管理器：服务商增删改查与它的密钥读写；列表带「密钥配没配」，删除时连同已保存的模型一起清。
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
        const refs = rows.value.map((provider) => ProviderModel.apiKeyRef(provider.id));
        const found = await this.secretManager.queryByRefs(refs);
        if (!found.ok) {
            return Result.err(found.error);
        }
        const items = rows.value.map((provider, index) => {
            const builtinConfigured = provider.builtinKey != null && BuiltinProviders.defaultApiKey(provider.builtinKey) != null;
            return new ProviderListItem(provider, found.value[refs[index]!] != null || builtinConfigured ? "set" : "not set");
        });
        return Result.ok(items);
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
            const now = Date.now();
            const provider = new LlmProvider({ id, builtinKey: null, protocol: input.protocol, baseUrl: HttpUtil.normalizeBaseUrl(input.baseUrl), displayName: name.value, headers: input.headers ?? {}, bodyParams: input.bodyParams ?? {}, isBuiltin: false, createdAtMs: now, updatedAtMs: now });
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

    /** 只改传了值的字段；返回改到的行数。 */
    async update(patch: EditProviderPatch): Promise<Result<number, AppError>> {
        const id = patch.id;
        return this.transactional(async (self) => {
            const got = await self.queryById(id);
            if (!got.ok) {
                return Result.err(got.error);
            }
            if (got.value.isBuiltin && patch.protocol !== undefined) {
                return Result.err(new AppError("PROVIDER_BUILTIN_PROVIDER", { detail: `Cannot change protocol of built-in provider: ${id}`, providerId: id }));
            }
            if (patch.displayName !== undefined) {
                const displayName = ProviderInputValidator.displayName(patch.displayName, id);
                if (!displayName.ok) {
                    return Result.err(displayName.error);
                }
            }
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
            return self.providerRepository.updateByParams(new ProviderChanges({ id, protocol: patch.protocol, baseUrl: patch.baseUrl === undefined ? undefined : HttpUtil.normalizeBaseUrl(patch.baseUrl), displayName: patch.displayName, headers: patch.headers, bodyParams: patch.bodyParams, updatedAtMs: Date.now() }));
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
            const deletedModels = await self.savedModelRepository.deleteByParams({ providerId: id });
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

    /**
     * 这个服务商发请求时能用的密钥：先读它自己保存的，没有再按内置编号取内置默认密钥。
     */
    async queryApiKeyByProvider(provider: Pick<LlmProvider, "id" | "builtinKey">): Promise<Result<string, AppError<"PROVIDER_API_KEY_NOT_SET">>> {
        const found = await this.secretManager.queryByRef(ProviderModel.apiKeyRef(provider.id));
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
