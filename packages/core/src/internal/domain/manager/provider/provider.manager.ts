/**
 * Provider 配置管理器：服务商增删改查，跨服务商表、已保存模型与模型建议的删除编排走事务。
 *
 * @module domain/manager/provider/provider.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Random } from "@/api/common/util/random.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import type { LlmProvider } from "@/api/model/provider/provider.js";
import { ProviderModel } from "@/api/model/provider/provider.js";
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
    private get savedModelManager() { return this.container.get("savedModelManager"); }
    private get suggestionManager() { return this.container.get("modelSuggestionManager"); }
    private get coordinatedWrite() { return this.container.get("coordinatedWrite"); }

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
            const displayName = name.value;
            const id = Random.uuid();
            const now = Date.now();
            const secretRef = input.apiKey ? ProviderModel.apiKeyRef(id) : null;
            const provider: LlmProvider = {
                id,
                builtinKey: null,
                protocol: input.protocol,
                baseUrl: HttpUtil.normalizeBaseUrl(input.baseUrl),
                displayName,
                secretRef,
                headers: input.headers ?? {},
                bodyParams: input.bodyParams ?? {},
                isBuiltin: false,
                createdAtMs: now,
                updatedAtMs: now,
            };
            const write = self.coordinatedWrite();
            if (input.apiKey) {
                const ref = secretRef!;
                write.register({
                    name: "set-secret",
                    execute: async () => {
                        await self.credentialManager.writeByRef(ref, input.apiKey!);
                        return Result.ok(undefined);
                    },
                    rollback: async () => {
                        await self.credentialManager.deleteByRef(ref);
                        return Result.ok(undefined);
                    },
                });
            }
            write.register({
                name: "insert-provider",
                execute: async () => {
                    const inserted = await self.providerRepository.insert(provider);
                    if (!inserted.ok) {
                        return Result.err(inserted.error);
                    }
                    return Result.ok(undefined);
                },
                rollback: async () => {
                    const removed = await self.providerRepository.deleteById(id);
                    if (!removed.ok) {
                        return Result.err(removed.error);
                    }
                    return Result.ok(undefined);
                },
            });
            const ran = await write.run();
            if (!ran.ok) {
                return Result.err(ran.error);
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
            const originalSecretRef = ProviderModel.resolveApiKeySecretRef(provider);
            const originalSecretValue = await self.credentialManager.queryByRef(originalSecretRef);
            let secretRef = provider.secretRef;
            let secretOp: "set" | "delete" | "noop" = "noop";
            let newSecretValue: string | null = null;
            if (patch.apiKey !== undefined) {
                if (patch.apiKey === "") {
                    secretOp = "delete";
                    secretRef = null;
                } else {
                    secretOp = "set";
                    secretRef = ProviderModel.apiKeyRef(id);
                    newSecretValue = patch.apiKey;
                }
            }
            let displayNameResult: Result<string, AppError>;
            if (patch.displayName !== undefined) {
                displayNameResult = ProviderInputValidator.displayName(patch.displayName, id);
            } else {
                displayNameResult = Result.ok(provider.displayName);
            }
            if (!displayNameResult.ok) {
                return Result.err(displayNameResult.error);
            }
            const updated: LlmProvider = {
                ...provider,
                protocol: patch.protocol ?? provider.protocol,
                baseUrl: patch.baseUrl ? HttpUtil.normalizeBaseUrl(patch.baseUrl) : provider.baseUrl,
                displayName: displayNameResult.value,
                headers: patch.headers ?? provider.headers,
                bodyParams: patch.bodyParams ?? provider.bodyParams,
                secretRef,
                updatedAtMs: Date.now(),
            };
            const write = self.coordinatedWrite();
            if (secretOp !== "noop") {
                write.register({
                    name: "write-secret",
                    execute: async () => {
                        if (secretOp === "delete") {
                            await self.credentialManager.deleteByRef(originalSecretRef);
                        } else {
                            await self.credentialManager.writeByRef(secretRef!, newSecretValue!);
                        }
                        return Result.ok(undefined);
                    },
                    rollback: async () => {
                        if (originalSecretValue != null) {
                            await self.credentialManager.writeByRef(originalSecretRef, originalSecretValue);
                        } else if (secretOp === "set") {
                            await self.credentialManager.deleteByRef(secretRef!);
                        }
                        return Result.ok(undefined);
                    },
                });
            }
            write.register({
                name: "update-provider",
                execute: async () => {
                    const stored = await self.providerRepository.updateById(id, providerChanges(updated));
                    if (!stored.ok) {
                        return Result.err(stored.error);
                    }
                    return Result.ok(undefined);
                },
                rollback: async () => {
                    const restored = await self.providerRepository.updateById(id, providerChanges(provider));
                    if (!restored.ok) {
                        return Result.err(restored.error);
                    }
                    return Result.ok(undefined);
                },
            });
            const ran = await write.run();
            if (!ran.ok) {
                return Result.err(ran.error);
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
            const provider = got.value;
            if (provider.isBuiltin) {
                return Result.err(new AppError("PROVIDER_BUILTIN_PROVIDER", { detail: `Cannot delete built-in provider: ${id}`, providerId: id }));
            }
            const ref = ProviderModel.resolveApiKeySecretRef(provider);
            const listedSuggestions = await self.suggestionManager.queryByProviderId(id);
            if (!listedSuggestions.ok) {
                return Result.err(listedSuggestions.error);
            }
            const suggestions = listedSuggestions.value;
            const listedSavedModels = await self.savedModelManager.queryByParams({ providerId: id });
            if (!listedSavedModels.ok) {
                return Result.err(listedSavedModels.error);
            }
            const savedModels = listedSavedModels.value;
            const secretValue = await self.credentialManager.queryByRef(ref);
            const write = self.coordinatedWrite();
            write.register({
                name: "delete-suggestions",
                execute: async () => {
                    const deleted = await self.suggestionManager.deleteByProviderId(id);
                    if (!deleted.ok) {
                        return Result.err(deleted.error);
                    }
                    return Result.ok(undefined);
                },
                rollback: async () => {
                    for (const suggestion of suggestions) {
                        await self.suggestionManager.upsert(suggestion);
                    }
                    return Result.ok(undefined);
                },
            });
            write.register({
                name: "delete-saved-models",
                execute: async () => {
                    const removed = await self.savedModelRepository.deleteByProviderId(id);
                    if (!removed.ok) {
                        return Result.err(removed.error);
                    }
                    return Result.ok(undefined);
                },
                rollback: async () => {
                    for (const model of savedModels) {
                        const inserted = await self.savedModelRepository.insert(model);
                        if (!inserted.ok) {
                            return Result.err(inserted.error);
                        }
                    }
                    return Result.ok(undefined);
                },
            });
            write.register({
                name: "delete-provider",
                execute: async () => {
                    const removed = await self.providerRepository.deleteById(id);
                    if (!removed.ok) {
                        return Result.err(removed.error);
                    }
                    return Result.ok(undefined);
                },
                rollback: async () => {
                    const restored = await self.providerRepository.insert(provider);
                    if (!restored.ok) {
                        return Result.err(restored.error);
                    }
                    return Result.ok(undefined);
                },
            });
            write.register({
                name: "delete-secret",
                execute: async () => {
                    await self.credentialManager.deleteByRef(ref);
                    return Result.ok(undefined);
                },
                rollback: async () => {
                    if (secretValue != null) {
                        await self.credentialManager.writeByRef(ref, secretValue);
                    }
                    return Result.ok(undefined);
                },
            });
            const ran = await write.run();
            if (!ran.ok) {
                return Result.err(ran.error);
            }
            return Result.ok(undefined);
        });
    }
}
