/**
 * Saved model label helpers for workspace currentModelId (UUID).
 */
import {SavedModelDisplayName} from '@novel-master/core/provider';
import {type AppError, Result} from '@novel-master/core/errors';
import type {ProvidersServiceDeps} from './providers.service';

export namespace ModelDisplayLabel {
    /** Primary row label: derived displayName (`服务商名称/modelName`). */
    export async function resolve(deps: Pick<ProvidersServiceDeps, 'providers' | 'providerModels'>, savedModelId: string): Promise<Result<string, AppError>> {
        const saved = await deps.providerModels.getSavedById(savedModelId);
        if (!saved.ok) return Result.err(saved.error);
        if (saved.value == null) {
            return Result.ok(savedModelId);
        }
        const provider = await deps.providers.get(saved.value.providerId);
        if (!provider.ok) return Result.err(provider.error);
        return Result.ok(SavedModelDisplayName.format(provider.value.displayName, saved.value.modelName));
    }
}
