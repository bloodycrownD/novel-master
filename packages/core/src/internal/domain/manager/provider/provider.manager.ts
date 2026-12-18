/**
 * Provider CRUD 管理器（裁定五下沉：实现宿主；应用侧类型仍是 api/service/provider/port 的
 * {@link ProviderService}）。service-rules §5.2 裁决⑥：装配链改交付
 * DefaultProviderService 门面实例（逐方法转调本管理器），本管理器继续供核心
 * 内部链直用（provider-model 服务、工厂装配、run 链）。
 *
 * @module domain/manager/provider/provider.manager
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import { Random } from "@/api/common/util/random.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { LlmProvider } from "@/api/model/provider/provider.js";
import { ProviderModel } from "@/api/model/provider/provider.js";
import { BuiltinProviders } from "@/internal/domain/model/provider/builtin-providers.js";
import { SqliteProviderRepository } from "@/internal/domain/repository/provider/impl/sqlite-provider.repository.js";
import { SqliteSavedModelRepository } from "@/internal/domain/repository/provider/impl/sqlite-saved-model.repository.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import type { CreateProviderInput, EditProviderPatch, ProviderListItem } from "@/internal/domain/model/provider/provider-service-types.js";

function requireNonEmptyDisplayName(raw: string, providerId?: string): Result<string, AppError> {
    const trimmed = raw.trim();
    if (trimmed === "") {
        return Result.err(new AppError("PROVIDER_INVALID_ARGUMENT", { descriptor: { key: "error.provider.display_name_required" }, ...(providerId != null ? { providerId } : {}) }));
    }
    return Result.ok(trimmed);
}

/**
 * Provider 配置管理器（登记表 `providers` 行的实现宿主，DefaultProviderService 逐方法
 * 转调）：依赖构造参数改取值属性（对象装配拍板②）——providers / saved-model 仓储
 * 经事务入口 repos 行取件，kkv 建议仓储经内部行 kkvModelSuggestionRepository 取
 *（均无内存状态，与原 providerBundle 行的每代装配一致），secretStore 行在用的时候才取。
 */
export class ProviderManager {
    private get repos() { return CoreContainer.get("repositoryManager"); }
    private get secretStore() { return CoreContainer.get("compositeSecretStore"); }
    /** kkv 建议仓储——原 suggestions() 现造收进内部行 kkvModelSuggestionRepository（拍板⑨「管理器不碰连接」：repo 树类不许在管理器里现造）；仓储无内存状态，行缓存一代一份与原每次现造语义一致。 */
    private get kkvModelSuggestionRepository() { return CoreContainer.get("kkvModelSuggestionRepository"); }

    async list(): Promise<Result<ProviderListItem[], AppError>> {
        // 已知失败走返回值（六期门⑦）：storage 失败收 Result.err，决定权交给上层。
        const rows = await this.repos.get(SqliteProviderRepository).list();
        if (!rows.ok) {
            return Result.err(rows.error);
        }
        const { secretStore } = this;
        const items = await Promise.all(rows.value.map(async (p): Promise<ProviderListItem> => {
            // 已配置 = SKSP 存了 key，或 builtin_key 命中内置默认（原 ProviderApiKey.isConfigured 内联）。
            const hasKey = await secretStore.has(ProviderModel.resolveApiKeySecretRef(p)) || (p.builtinKey != null && BuiltinProviders.defaultApiKey(p.builtinKey) != null);
            return { ...p, apiKeyStatus: hasKey ? "set" : "not set" };
        }));
        return Result.ok(items);
    }

    async get(id: string): Promise<Result<LlmProvider, AppError>> {
        const p = await this.repos.get(SqliteProviderRepository).findById(id);
        if (!p.ok) {
            return Result.err(p.error);
        }
        if (p.value == null) {
            return Result.err(new AppError("PROVIDER_NOT_FOUND", { detail: `Provider not found: ${id}`, providerId: id }));
        }
        return Result.ok(p.value);
    }

    async create(input: CreateProviderInput): Promise<Result<LlmProvider, AppError>> {
        const name = requireNonEmptyDisplayName(input.displayName);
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

        // S-1：secretStore.set → providers.insert 这条跨资源写链走 CoordinatedWrite。
        // 中间步骤失败时逆序补偿：先删 provider 行，再删 secret，避免留半套凭据。
        const write = CoreContainer.get("coordinatedWrite")();
        if (input.apiKey) {
            const ref = secretRef!;
            write.register({
                name: "set-secret",
                execute: async () => {
                    await this.secretStore.set(ref, input.apiKey!);
                    return Result.ok(undefined);
                },
                rollback: async () => {
                    if (await this.secretStore.has(ref)) {
                        await this.secretStore.delete(ref);
                    }
                    return Result.ok(undefined);
                },
            });
        }
        write.register({
            name: "insert-provider",
            execute: async () => {
                const inserted = await this.repos.get(SqliteProviderRepository).insert(provider);
                if (!inserted.ok) {
                    return Result.err(inserted.error);
                }
                return Result.ok(undefined);
            },
            rollback: async () => {
                const removed = await this.repos.get(SqliteProviderRepository).delete(id);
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
    }

    async edit(id: string, patch: EditProviderPatch): Promise<Result<LlmProvider, AppError>> {
        const got = await this.get(id);
        if (!got.ok) {
            return Result.err(got.error);
        }
        const provider = got.value;
        if (provider.isBuiltin && patch.protocol !== undefined) {
            return Result.err(new AppError("PROVIDER_BUILTIN_PROVIDER", { detail: `Cannot change protocol of built-in provider: ${id}`, providerId: id }));
        }

        // 先捕获原始 secret 明文与 ref，用于回滚时精确恢复（secretStore 没有事务，
        // 只能在应用层用「读到旧值 → 失败时写回」来补偿）。
        const originalSecretRef = ProviderModel.resolveApiKeySecretRef(provider);
        const originalSecretValue = await this.secretStore.get(originalSecretRef);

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

        const displayNameResult = patch.displayName !== undefined ? requireNonEmptyDisplayName(patch.displayName, id) : Result.ok(provider.displayName);
        if (!displayNameResult.ok) {
            return Result.err(displayNameResult.error);
        }
        const displayName = displayNameResult.value;
        const updated: LlmProvider = {
            ...provider,
            protocol: patch.protocol ?? provider.protocol,
            baseUrl: patch.baseUrl ? HttpUtil.normalizeBaseUrl(patch.baseUrl) : provider.baseUrl,
            displayName,
            headers: patch.headers ?? provider.headers,
            bodyParams: patch.bodyParams ?? provider.bodyParams,
            secretRef,
            updatedAtMs: Date.now(),
        };

        // S-1：secretStore 写 → providers.update 走 CoordinatedWrite。
        // secret 回滚靠上面捕获的原始明文；providers 回滚靠 update 回原始行。
        const write = CoreContainer.get("coordinatedWrite")();
        if (secretOp !== "noop") {
            write.register({
                name: "write-secret",
                execute: async () => {
                    if (secretOp === "delete") {
                        if (await this.secretStore.has(originalSecretRef)) {
                            await this.secretStore.delete(originalSecretRef);
                        }
                    } else {
                        await this.secretStore.set(secretRef!, newSecretValue!);
                    }
                    return Result.ok(undefined);
                },
                rollback: async () => {
                    if (originalSecretValue != null) {
                        await this.secretStore.set(originalSecretRef, originalSecretValue);
                    } else if (secretOp === "set") {
                        // 原状态没有 secret：删掉新写的，避免留孤儿凭据。
                        if (await this.secretStore.has(secretRef!)) {
                            await this.secretStore.delete(secretRef!);
                        }
                    }
                    return Result.ok(undefined);
                },
            });
        }
        write.register({
            name: "update-provider",
            execute: async () => {
                const stored = await this.repos.get(SqliteProviderRepository).update(updated);
                if (!stored.ok) {
                    return Result.err(stored.error);
                }
                return Result.ok(undefined);
            },
            rollback: async () => {
                const restored = await this.repos.get(SqliteProviderRepository).update(provider);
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
    }

    async delete(id: string): Promise<Result<void, AppError>> {
        const got = await this.get(id);
        if (!got.ok) {
            return Result.err(got.error);
        }
        const provider = got.value;
        if (provider.isBuiltin) {
            return Result.err(new AppError("PROVIDER_BUILTIN_PROVIDER", { detail: `Cannot delete built-in provider: ${id}`, providerId: id }));
        }

        // S-1：五步顺序写跨 suggestions / savedModels / providers / secretStore 四个域。
        // 先把待删数据快照下来，失败时逆序恢复，保证不留半套。
        const ref = ProviderModel.resolveApiKeySecretRef(provider);
        const listedSuggestions = await this.kkvModelSuggestionRepository.listByProvider(id);
        if (!listedSuggestions.ok) {
            return Result.err(listedSuggestions.error);
        }
        const suggestions = listedSuggestions.value;
        const listedSavedModels = await this.repos.get(SqliteSavedModelRepository).listByProvider(id);
        if (!listedSavedModels.ok) {
            return Result.err(listedSavedModels.error);
        }
        const savedModels = listedSavedModels.value;
        const secretValue = await this.secretStore.get(ref);

        // ⚠️ `currentModelId` 是**软指针**，不是内容引用；本服务不清理它，软指针复位
        // 是调用方的既有契约。两个调用方都在 **delete 之前**读一次 currentModelId 并按
        // `saved.providerId === id` 算好 clearCurrentModel，**delete 成功返回之后**
        // 才 resetCurrentModelId（currentProviderId 同理）：
        //   - apps/desktop/src/main/ipc/handlers/providers.ts `handleProvidersDelete`
        //   - apps/mobile/src/screens/stack/ProvidersScreen.tsx `deleteProviderOne`
        // 顺序不可换：delete 会级联抹掉本 provider 名下的 saved model 行，
        // 之后再 getSavedById 恒为 null ⇒ reset 永不执行 ⇒ currentModelId 悬空
        // 固化进新会话的 agent_config_json，发消息才抛 INVALID_SAVED_MODEL_ID。
        //
        // ⚠️⚠️ 改动任一调用方（新增第三个端、或调整上述顺序）**必须**同步复核另外
        // 两端，否则软指针悬空会静默复发。

        const write = CoreContainer.get("coordinatedWrite")();
        write.register({
            name: "delete-suggestions",
            execute: async () => {
                const deleted = await this.kkvModelSuggestionRepository.deleteByProvider(id);
                if (!deleted.ok) {
                    return deleted;
                }
                return Result.ok(undefined);
            },
            rollback: async () => {
                for (const s of suggestions) {
                    await this.kkvModelSuggestionRepository.upsert(s);
                }
                return Result.ok(undefined);
            },
        });
        write.register({
            name: "delete-saved-models",
            execute: async () => {
                const removed = await this.repos.get(SqliteSavedModelRepository).deleteByProvider(id);
                if (!removed.ok) {
                    return Result.err(removed.error);
                }
                return Result.ok(undefined);
            },
            rollback: async () => {
                for (const m of savedModels) {
                    const inserted = await this.repos.get(SqliteSavedModelRepository).insert(m);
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
                const removed = await this.repos.get(SqliteProviderRepository).delete(id);
                if (!removed.ok) {
                    return Result.err(removed.error);
                }
                return Result.ok(undefined);
            },
            rollback: async () => {
                const restored = await this.repos.get(SqliteProviderRepository).insert(provider);
                if (!restored.ok) {
                    return Result.err(restored.error);
                }
                return Result.ok(undefined);
            },
        });
        write.register({
            name: "delete-secret",
            execute: async () => {
                if (await this.secretStore.has(ref)) {
                    await this.secretStore.delete(ref);
                }
                return Result.ok(undefined);
            },
            rollback: async () => {
                if (secretValue != null) {
                    await this.secretStore.set(ref, secretValue);
                }
                return Result.ok(undefined);
            },
        });
        const ran = await write.run();
        if (!ran.ok) {
            return Result.err(ran.error);
        }
        return Result.ok(undefined);
    }
}
