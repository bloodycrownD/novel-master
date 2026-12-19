/**
 * Provider model 服务：逐方法转调拉取管理器与已保存模型管理器。
 *
 * @module service/provider/impl/model.service
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { FetchedModel } from "@/api/model/provider/fetched-model.js";
import type { Model } from "@/api/model/provider/model.js";
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { CreateModelInput, UpdateModelInput } from "@/internal/domain/model/provider/provider-service-types.js";
import type { ModelPickerRows } from "@/internal/domain/model/provider/model-picker.js";
import type { ModelService } from "../port/model.port.js";

export class DefaultModelService implements ModelService {
    private get modelFetchManager() { return CoreContainer.get("modelFetchManager"); }
    private get modelManager() { return CoreContainer.get("modelManager"); }

    fetch(providerId: string): Promise<InFlightRequest<FetchedModel[]>> {
        return this.modelFetchManager.fetchByProviderId(providerId);
    }

    save(input: CreateModelInput): Promise<Result<Model, AppError>> {
        return this.modelManager.insert(input);
    }

    list(providerId: string): Promise<Result<Model[], AppError>> {
        return this.modelManager.queryByParams({ providerId });
    }

    selectableList(providerId: string): Promise<Result<Model[], AppError>> {
        return this.modelManager.queryByParams({ providerId, enabled: true });
    }

    updateByParams(input: UpdateModelInput): Promise<Result<Model, AppError>> {
        return this.modelManager.updateByParams(input);
    }

    delete(savedModelId: string): Promise<Result<void, AppError>> {
        return this.modelManager.deleteById(savedModelId);
    }


    getById(savedModelId: string): Promise<Result<Model | null, AppError>> {
        return this.modelManager.queryById(savedModelId);
    }

    getContextWindow(savedModelId: string): Promise<Result<number | null, AppError>> {
        return this.modelManager.queryContextWindowById(savedModelId);
    }

    getTokenCounterMode(savedModelId: string): Promise<Result<TokenizerOverride, AppError>> {
        return this.modelManager.queryTokenCounterModeById(savedModelId);
    }

    modelPickerRows(params: { currentId?: string; selectedId?: string }): Promise<Result<ModelPickerRows, AppError>> {
        return this.modelManager.modelPickerRows(params);
    }

    setDefaultModel(params: { savedModelId: string }): Promise<Result<void, AppError>> {
        return this.modelManager.updateDefaultById(params.savedModelId);
    }
}
