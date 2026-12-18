import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { LlmProvider } from "@/api/model/provider/provider.js";

export interface ProviderPort {
    list(): Promise<Result<LlmProvider[], AppError>>;
    findById(id: string): Promise<Result<LlmProvider | null, AppError>>;
    insert(provider: LlmProvider): Promise<Result<void, AppError>>;
    update(provider: LlmProvider): Promise<Result<void, AppError>>;
    delete(id: string): Promise<Result<boolean, AppError>>;
}
