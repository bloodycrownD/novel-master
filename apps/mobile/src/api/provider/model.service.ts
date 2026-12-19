/**
 * 已保存模型在手机端的服务：直接实现核心包的模型服务端口并薄转发，
 * 外加只有手机端才做的两件事——把拉取模型的结果等出来再给界面、算出一行模型的展示文本。
 *
 * @module api/provider/model.service
 */
import type {AppError, Outcome, Result} from '@novel-master/core/common';
import type {FetchedModel, Model} from '@novel-master/core/model/provider';
import type {CreateModelInput, ModelPickerRow, UpdateModelInput, ModelService as CoreModelPort} from '@novel-master/core/service/provider';
import type {InFlightRequest} from '@novel-master/core/common';
import {CoreServices} from '@novel-master/core/registry';
import {Container} from '@/lib/container';
import {ModelDisplayLabel} from '@/lib/logic/providers/model-display-label';

export class ModelService implements CoreModelPort {
    private get modelCoreService(): CoreModelPort {
        return CoreServices.get('modelService');
    }

    /** 向服务商拉取模型名单，不落库；同一服务商正在拉取时返回同一个在途请求。 */
    fetch(providerId: string): Promise<InFlightRequest<FetchedModel[]>> {
        return this.modelCoreService.fetch(providerId);
    }

    /** 拉取模型名单并等它结束；被取消时返回已取消。 */
    async fetchModels(providerId: string): Promise<Outcome<FetchedModel[]>> {
        const request = await this.modelCoreService.fetch(providerId);
        return request.result;
    }

    save(input: CreateModelInput): Promise<Result<Model, AppError>> {
        return this.modelCoreService.save(input);
    }

    /** 管理列表：全量，含已关闭的模型。 */
    list(providerId: string): Promise<Result<Model[], AppError>> {
        return this.modelCoreService.list(providerId);
    }

    /** 可选列表：只有启用的模型。 */
    selectableList(providerId: string): Promise<Result<Model[], AppError>> {
        return this.modelCoreService.selectableList(providerId);
    }

    updateByParams(input: UpdateModelInput): Promise<Result<Model, AppError>> {
        return this.modelCoreService.updateByParams(input);
    }

    delete(savedModelId: string): Promise<Result<void, AppError>> {
        return this.modelCoreService.delete(savedModelId);
    }


    getById(savedModelId: string): Promise<Result<Model | null, AppError>> {
        return this.modelCoreService.getById(savedModelId);
    }

    /** 模型下拉选项框要的行：全服务商下已启用的模型。 */
    queryValidModels(): Promise<Result<ModelPickerRow[], AppError>> {
        return this.modelCoreService.queryValidModels();
    }

    /** 设为默认模型：已关闭的模型不允许。 */
    setDefaultModel(params: {savedModelId: string}): Promise<Result<void, AppError>> {
        return this.modelCoreService.setDefaultModel(params);
    }

    /** 一行模型的展示文本；已关闭、已删除、读取失败一律显示「模型不存在」。 */
    async modelLabelText(savedModelId: string): Promise<string> {
        const resolved = await ModelDisplayLabel.resolve({providers: Container.get('providerService'), models: this}, savedModelId);
        return resolved.label;
    }
}
