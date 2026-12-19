/**
 * KKV `nm-model-suggestions` repository。
 *
 * @module domain/repo/provider/kkv-model-suggestion.repository
 */

import { SerializationDecode } from "@/api/common/serialization/serialization-decode.js";
import { type AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CoreContainer, type Pickup } from "@/api/registry/core-container.js";
import type { ModelSuggestion } from "../../../model/provider/model-suggestion.js";
import { ModelSuggestionCache } from "../../../model/provider/model-suggestion-cache.js";
import { modelSuggestionCacheSchema } from "../../../model/provider/model-suggestion-cache.schema.js";
import { SqliteKkvRepository } from "../../kkv/impl/sqlite-kkv.repository.js";
import type { ModelSuggestionPort } from "../port/model-suggestion.port.js";

/** KKV module for per-provider fetch candidate caches. */
const MODULE = "nm-model-suggestions";

/** KKV-backed model suggestion repository；事务内实例经容器取绑事务连接的 KKV 仓储。 */
export class KkvModelSuggestionRepository implements ModelSuggestionPort {
    private container: Pickup = CoreContainer;

    bindContainer(container: Pickup): void {
        this.container = container;
    }

    private get kkv() { return this.container.get("repositoryManager").get(SqliteKkvRepository); }

    async queryByProviderId(providerId: string): Promise<Result<ModelSuggestion[], AppError>> {
        const cache = await this.readCache(providerId);
        if (!cache.ok) return Result.err(cache.error);
        return Result.ok(cache.value.models.map((entry) => ({ providerId, vendorModelId: entry.vendorModelId, displayName: entry.displayName, stale: entry.stale, lastSeenAtMs: entry.lastSeenAtMs })));
    }

    async upsert(suggestion: ModelSuggestion): Promise<Result<void, AppError>> {
        const cache = await this.readCache(suggestion.providerId);
        if (!cache.ok) return Result.err(cache.error);
        const models = [...cache.value.models];
        const index = models.findIndex((m) => m.vendorModelId === suggestion.vendorModelId);
        const entry = { vendorModelId: suggestion.vendorModelId, displayName: suggestion.displayName, stale: suggestion.stale, lastSeenAtMs: suggestion.lastSeenAtMs };
        if (index >= 0) {
            models[index] = entry;
        } else {
            models.push(entry);
        }
        return this.writeCache(suggestion.providerId, { schemaVersion: 1, models });
    }

    async updateStaleByProviderId(providerId: string, seen: ReadonlySet<string>): Promise<Result<void, AppError>> {
        const cache = await this.readCache(providerId);
        if (!cache.ok) return Result.err(cache.error);
        const now = Date.now();
        const byId = new Map(cache.value.models.map((m) => [m.vendorModelId, m]));
        for (const entry of cache.value.models) {
            if (!seen.has(entry.vendorModelId)) {
                byId.set(entry.vendorModelId, { ...entry, stale: true });
            }
        }
        for (const vendorModelId of seen) {
            const existing = byId.get(vendorModelId);
            byId.set(vendorModelId, { vendorModelId, displayName: existing?.displayName ?? null, stale: false, lastSeenAtMs: now });
        }
        return this.writeCache(providerId, { schemaVersion: 1, models: [...byId.values()] });
    }

    async deleteByProviderId(providerId: string): Promise<Result<void, AppError>> {
        const deleted = await this.kkv.delete(MODULE, providerId);
        if (!deleted.ok) return Result.err(deleted.error);
        return Result.ok(undefined);
    }

    private async readCache(providerId: string): Promise<Result<ModelSuggestionCache, AppError>> {
        const raw = await this.kkv.get(MODULE, providerId);
        if (!raw.ok) return Result.err(raw.error);
        if (raw.value == null) return Result.ok({ schemaVersion: 1, models: [] });
        const decoded = SerializationDecode.decode(JSON.parse(raw.value.value) as unknown, modelSuggestionCacheSchema);
        return decoded;
    }

    private writeCache(providerId: string, cache: ModelSuggestionCache): Promise<Result<void, AppError>> {
        return this.kkv.set(MODULE, providerId, JSON.stringify(cache));
    }
}
