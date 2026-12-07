import type { AppError } from "@/internal/errors/app-error.js";
import type { Result } from "@/internal/errors/either.js";
import type { LlmProvider } from "../../../model/provider/provider.js";

export interface ProviderRepository {
    list(): Promise<Result<LlmProvider[], AppError>>;
    findById(id: string): Promise<Result<LlmProvider | null, AppError>>;
    insert(provider: LlmProvider): Promise<void>;
    update(provider: LlmProvider): Promise<void>;
    delete(id: string): Promise<boolean>;
}
