/**
 * Provider 配置管理器：服务商增删改查，跨服务商表、已保存模型与模型建议的删除编排走事务。
 *
 * @module domain/manager/provider/provider.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Random } from "@/api/common/util/random.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import { LlmProvider, ProviderModel } from "@/api/model/provider/provider.js";
import { ProviderInputValidator } from "@/internal/domain/component/provider/provider-input.validator.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { ProviderChanges } from "@/internal/domain/repository/provider/port/provider.port.js";
import { type CreateProviderInput, type EditProviderPatch, ProviderListItem } from "@/internal/domain/model/provider/provider-service-types.js";

export class ProviderManager extends BaseManager {
    protected readonly row = "providerManager";

    private get providerRepository() { return this.container.get("providerRepository"); }
    private get savedModelRepository() { return this.container.get("savedModelRepository"); }
    private get credentialManager() { return this.container.get("providerCredentialManager"); }

    async queryAll(): Promise<Result<ProviderListItem[], AppError>> {
        const rows = await this.providerRepository.queryAll();
        if (!rows.ok) {
            return Result.err(rows.error);
        }
        const statuses = await this.credentialManager.queryStatusByProviders(rows.value);
        if (!statuses.ok) {
            return Result.err(statuses.error);
        }
        return Result.ok(rows.value.map((provider, index) => new ProviderListItem(provider, statuses.value[index]!)));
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
                const written = await self.credentialManager.insertByProvider(provider, input.apiKey);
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
                const cleared = await self.credentialManager.deleteByProvider(updated);
                if (!cleared.ok) {
                    return Result.err(cleared.error);
                }
            } else if (patch.apiKey != null) {
                const written = await self.credentialManager.insertByProvider(updated, patch.apiKey);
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
    async queryApiKey(id: string): Promise<Result<string | null, AppError>> {
        const provider = await this.queryById(id);
        if (!provider.ok) {
            return Result.err(provider.error);
        }
        return this.credentialManager.queryByProvider(provider.value);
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
            const deletedKey = await self.credentialManager.deleteByProvider(got.value);
            if (!deletedKey.ok) {
                return Result.err(deletedKey.error);
            }
            return Result.ok(undefined);
        });
    }
}
