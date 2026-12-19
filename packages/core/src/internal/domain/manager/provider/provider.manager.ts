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
import type { ProviderChanges } from "@/internal/domain/repository/provider/port/provider.port.js";
import type { CreateProviderInput, EditProviderPatch, ProviderListItem } from "@/internal/domain/model/provider/provider-service-types.js";

function providerChanges(provider: LlmProvider): ProviderChanges {
    return {
        protocol: provider.protocol,
        baseUrl: provider.baseUrl,
        displayName: provider.displayName,
        secretRef: provider.secretRef,
        headers: provider.headers,
        bodyParams: provider.bodyParams,
        updatedAtMs: provider.updatedAtMs,
    };
}

export class ProviderManager extends BaseManager {
    protected readonly row = "providerManager";

    private get providerRepository() { return this.container.get("providerRepository"); }
    private get savedModelRepository() { return this.container.get("savedModelRepository"); }
    private get credentialManager() { return this.container.get("providerCredentialManager"); }
    private get suggestionManager() { return this.container.get("modelSuggestionManager"); }

    async queryAll(): Promise<Result<ProviderListItem[], AppError>> {
        const rows = await this.providerRepository.queryAll();
        if (!rows.ok) {
            return Result.err(rows.error);
        }
        const items = await Promise.all(rows.value.map(async (provider): Promise<ProviderListItem> => ({ ...provider, apiKeyStatus: await this.credentialManager.queryStatusByProvider(provider) })));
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
            const secretRef = input.apiKey ? ProviderModel.apiKeyRef(id) : null;
            const provider = new LlmProvider(id, null, input.protocol, HttpUtil.normalizeBaseUrl(input.baseUrl), name.value, secretRef, input.headers ?? {}, input.bodyParams ?? {}, false, Date.now(), Date.now());
            if (input.apiKey) {
                await self.credentialManager.writeByRef(secretRef!, input.apiKey);
            }
            const inserted = await self.providerRepository.insert(provider);
            if (!inserted.ok) {
                if (secretRef != null) {
                    await self.credentialManager.deleteByRef(secretRef);
                }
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
            const originalRef = ProviderModel.resolveApiKeySecretRef(provider);
            const originalValue = await self.credentialManager.queryByRef(originalRef);
            if (patch.apiKey === "") {
                await self.credentialManager.deleteByRef(originalRef);
            } else if (patch.apiKey != null) {
                await self.credentialManager.writeByRef(secretRef!, patch.apiKey);
            }
            const stored = await self.providerRepository.updateById(id, providerChanges(updated));
            if (!stored.ok) {
                if (originalValue != null) {
                    await self.credentialManager.writeByRef(originalRef, originalValue);
                } else if (patch.apiKey != null && patch.apiKey !== "") {
                    await self.credentialManager.deleteByRef(secretRef!);
                }
                return Result.err(stored.error);
            }
            return Result.ok(updated);
        });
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
            const deletedSuggestions = await self.suggestionManager.deleteByProviderId(id);
            if (!deletedSuggestions.ok) {
                return Result.err(deletedSuggestions.error);
            }
            const deletedModels = await self.savedModelRepository.deleteByProviderId(id);
            if (!deletedModels.ok) {
                return Result.err(deletedModels.error);
            }
            const deleted = await self.providerRepository.deleteById(id);
            if (!deleted.ok) {
                return Result.err(deleted.error);
            }
            await self.credentialManager.deleteByRef(ProviderModel.resolveApiKeySecretRef(got.value));
            return Result.ok(undefined);
        });
    }
}
