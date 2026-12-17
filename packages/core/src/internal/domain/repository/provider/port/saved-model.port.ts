import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { SavedModel } from "@/api/model/provider/saved-model.js";

export interface SavedModelPort {
    listByProvider(providerId: string): Promise<Result<SavedModel[], AppError>>;
    findById(id: string): Promise<Result<SavedModel | null, AppError>>;
    insert(model: SavedModel): Promise<Result<void, AppError>>;
    updateById(model: SavedModel): Promise<Result<void, AppError>>;
    deleteById(id: string): Promise<Result<boolean, AppError>>;
    deleteByProvider(providerId: string): Promise<Result<void, AppError>>;
}
