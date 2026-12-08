import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { SavedModel } from "@/api/model/provider/saved-model.js";

export interface SavedModelRepository {
    listByProvider(providerId: string): Promise<Result<SavedModel[], AppError>>;
    findById(id: string): Promise<Result<SavedModel | null, AppError>>;
    insert(model: SavedModel): Promise<void>;
    updateById(model: SavedModel): Promise<void>;
    deleteById(id: string): Promise<boolean>;
    deleteByProvider(providerId: string): Promise<void>;
}
