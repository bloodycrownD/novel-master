/**
 * Provider model 服务：逐方法转调拉取管理器与已保存模型管理器。
 *
 * @module service/provider/impl/model.service
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { FetchedModel } from "@/api/model/provider/fetched-model.js";
import type { Model } from "@/api/model/provider/model.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { CreateModelInput, ModelQueryParams, UpdateModelInput } from "@/internal/domain/model/model/model-service-types.js";
import type { ModelPickerRow } from "@/internal/domain/model/model/model-picker.js";
import type { ModelService } from "../port/model.port.js";

export class DefaultModelService implements ModelService {
    private get modelFetchManager() { return CoreContainer.get("modelFetchManager"); }
    private get modelManager() { return CoreContainer.get("modelManager"); }

    fetchByProviderId(providerId: string): Promise<InFlightRequest<FetchedModel[]>> {
        return this.modelFetchManager.fetchByProviderId(providerId);
    }

    insert(input: CreateModelInput): Promise<Result<Model, AppError>> {
        return this.modelManager.insert(input);
    }

    queryByParams(params: ModelQueryParams): Promise<Result<Model[], AppError>> {
        return this.modelManager.queryByParams(params);
    }

    queryById(savedModelId: string): Promise<Result<Model | null, AppError>> {
        return this.modelManager.queryById(savedModelId);
    }

    queryBySession(sessionId: string): Promise<Result<Model, AppError>> {
        return this.modelManager.queryBySession(sessionId);
    }

    updateByParams(input: UpdateModelInput): Promise<Result<Model, AppError>> {
        return this.modelManager.updateByParams(input);
    }

    deleteById(savedModelId: string): Promise<Result<void, AppError>> {
        return this.modelManager.deleteById(savedModelId);
    }

    queryValidModels(): Promise<Result<ModelPickerRow[], AppError>> {
        return this.modelManager.queryValidModels();
    }

    updateDefaultById(savedModelId: string): Promise<Result<void, AppError>> {
        return this.modelManager.updateDefaultById(savedModelId);
    }
}
