/**
 * 已保存模型在手机端的服务：直接实现核心包的模型服务端口并薄转发，
 * 外加只有手机端才做的两件事——把拉取模型的结果等出来再给界面、算出一行模型的展示文本。
 *
 * @module api/provider/provider-model.service
 */
import type {AppError, Outcome, Result} from '@novel-master/core/common';
import type {FetchedModel, SavedModel} from '@novel-master/core/model/provider';
import type {SavedModelSettingsPatch} from '@novel-master/core/model/provider';
import type {ModelPickerRows, ProviderModelService as CoreProviderModelPort} from '@novel-master/core/service/provider';
import type {TokenizerOverride} from '@novel-master/core/model/tokenizer';
import type {InFlightRequest} from '@novel-master/core/common';
import {CoreServices} from '@novel-master/core/registry';
import {Container} from '@/lib/container';
import {ModelDisplayLabel} from '@/lib/logic/providers/model-display-label';

export class ProviderModelService implements CoreProviderModelPort {
    private get ProviderModelCoreService(): CoreProviderModelPort {
        return CoreServices.get('providerModelService');
    }

    /** 向服务商拉取模型名单，不落库；同一服务商正在拉取时返回同一个在途请求。 */
    fetch(providerId: string): Promise<InFlightRequest<FetchedModel[]>> {
        return this.ProviderModelCoreService.fetch(providerId);
    }

    /** 拉取模型名单并等它结束；被取消时返回已取消。 */
    async fetchModels(providerId: string): Promise<Outcome<FetchedModel[]>> {
        const request = await this.ProviderModelCoreService.fetch(providerId);
        return request.result;
    }

    save(providerId: string, vendorModelId: string, modelName?: string): Promise<Result<SavedModel, AppError>> {
        return this.ProviderModelCoreService.save(providerId, vendorModelId, modelName);
    }

    /** 管理列表：全量，含已关闭的模型。 */
    savedList(providerId: string): Promise<Result<SavedModel[], AppError>> {
        return this.ProviderModelCoreService.savedList(providerId);
    }

    /** 可选列表：只有启用的模型。 */
    selectableList(providerId: string): Promise<Result<SavedModel[], AppError>> {
        return this.ProviderModelCoreService.selectableList(providerId);
    }

    editSaved(savedModelId: string, modelName?: string): Promise<Result<SavedModel, AppError>> {
        return this.ProviderModelCoreService.editSaved(savedModelId, modelName);
    }

    deleteSaved(savedModelId: string): Promise<Result<void, AppError>> {
        return this.ProviderModelCoreService.deleteSaved(savedModelId);
    }

    setEnabled(savedModelId: string, enabled: boolean): Promise<Result<SavedModel, AppError>> {
        return this.ProviderModelCoreService.setEnabled(savedModelId, enabled);
    }

    updateSettings(savedModelId: string, patch: SavedModelSettingsPatch): Promise<Result<SavedModel, AppError>> {
        return this.ProviderModelCoreService.updateSettings(savedModelId, patch);
    }

    resetContextWindowToDefault(savedModelId: string): Promise<Result<SavedModel, AppError>> {
        return this.ProviderModelCoreService.resetContextWindowToDefault(savedModelId);
    }

    getSavedById(savedModelId: string): Promise<Result<SavedModel | null, AppError>> {
        return this.ProviderModelCoreService.getSavedById(savedModelId);
    }

    getContextWindow(savedModelId: string): Promise<Result<number | null, AppError>> {
        return this.ProviderModelCoreService.getContextWindow(savedModelId);
    }

    getTokenCounterMode(savedModelId: string): Promise<Result<TokenizerOverride, AppError>> {
        return this.ProviderModelCoreService.getTokenCounterMode(savedModelId);
    }

    /** 模型选择器要的行：全服务商的可选模型，可带当前选中和一个已关闭的选中项。 */
    modelPickerRows(params: {currentId?: string; selectedId?: string}): Promise<Result<ModelPickerRows, AppError>> {
        return this.ProviderModelCoreService.modelPickerRows(params);
    }

    /** 设为默认模型：已关闭的模型不允许。 */
    setDefaultModel(params: {savedModelId: string}): Promise<Result<void, AppError>> {
        return this.ProviderModelCoreService.setDefaultModel(params);
    }

    /** 一行模型的展示文本；已关闭、已删除、读取失败一律显示「模型不存在」。 */
    async modelLabelText(savedModelId: string): Promise<string> {
        const resolved = await ModelDisplayLabel.resolve({providers: Container.get('providerService'), providerModels: this}, savedModelId);
        return resolved.label;
    }
}
