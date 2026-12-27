/**
 * 已保存模型在手机端的服务：和核心包的模型服务同名同参，逐个方法转手。
 *
 * @module api/provider/model.service
 */

import type {AppError, Result} from '@novel-master/core/common';
import type {Model} from '@novel-master/core/model/provider';
import type {CreateModelInput, UpdateModelInput, ModelQueryParams, ModelService as CoreModelPort} from '@novel-master/core/service/model';
import {CoreServices} from '@novel-master/core/registry';

export class ModelService implements CoreModelPort {
    private get modelCoreService(): CoreModelPort {
        return CoreServices.get('modelService');
    }

    fetchByProviderId(providerId: string) {
        return this.modelCoreService.fetchByProviderId(providerId);
    }

    insert(input: CreateModelInput): Promise<Result<Model, AppError>> {
        return this.modelCoreService.insert(input);
    }

    queryByParams(params: ModelQueryParams): Promise<Result<Model[], AppError>> {
        return this.modelCoreService.queryByParams(params);
    }

    queryById(savedModelId: string): Promise<Result<Model | null, AppError>> {
        return this.modelCoreService.queryById(savedModelId);
    }

    queryBySession(sessionId: string): Promise<Result<Model, AppError>> {
        return this.modelCoreService.queryBySession(sessionId);
    }

    updateByParams(input: UpdateModelInput): Promise<Result<Model, AppError>> {
        return this.modelCoreService.updateByParams(input);
    }

    deleteById(savedModelId: string): Promise<Result<void, AppError>> {
        return this.modelCoreService.deleteById(savedModelId);
    }

    queryValidModels() {
        return this.modelCoreService.queryValidModels();
    }

    updateDefaultById(savedModelId: string): Promise<Result<void, AppError>> {
        return this.modelCoreService.updateDefaultById(savedModelId);
    }
}
