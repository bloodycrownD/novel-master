import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { LlmProvider } from "@/api/model/provider/provider.js";

export interface ProviderRepository {
    list(): Promise<Result<LlmProvider[], AppError>>;
    findById(id: string): Promise<Result<LlmProvider | null, AppError>>;
    insert(provider: LlmProvider): Promise<void>;
    update(provider: LlmProvider): Promise<void>;
    delete(id: string): Promise<boolean>;
}
