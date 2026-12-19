/**
 * 搜索配置域服务实现：core SearchConfigStore 的手机端窄口——方法名与核心包 store 完全
 * 同名（两屏 12 处调用点零改动）；引擎模板域校验（§3.3：屏的 SearchParts 直引改道）
 * 经核心 searchParts 行一行转调。搜索是唯一在 service-factory 里换构造调用的域
 * （`runtime.searchConfig` 直通 → 本工厂）。方法面见 `../port/search.port.ts`。
 */
import {CoreServices} from '@novel-master/core/registry';
import type {SearchConfigPublic, SearchEngineTemplate} from '@novel-master/core/model/search';
import type {AppError, Result} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import type {CreateCustomEngineInput, SearchService as SearchPort, SearchConfigSaveError, SearchTemplateValidationError, UpdateCustomEngineInput} from '../port/search.port';

type CustomEngineSaveResult = Result<void, SearchConfigSaveError | AppError>;

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；registry 行是唯一调用方，内联会把域装配搬进行体
export class SearchService implements SearchPort {
    private get searchConfig() { return Container.get('searchConfig'); }
    private get searchPartsCoreService() { return CoreServices.get('searchPartsService'); }

    readConfig(): Promise<Result<SearchConfigPublic, AppError>> {
        return this.searchConfig.readConfig();
    }

    /** 引擎模板域校验（成员名逐字保留，§3.3）：核心零件行现取转调，错误码与文案不变。 */
    validateTemplate(raw: unknown): Result<SearchEngineTemplate, SearchTemplateValidationError> {
        return this.searchPartsCoreService.validateTemplate(raw);
    }

    setEnabled(engineId: string, on: boolean): Promise<Result<void, AppError>> {
        return this.searchConfig.setEnabled(engineId, on);
    }

    saveEngineKey(engineId: string, apiKey: string): Promise<Result<void, AppError>> {
        return this.searchConfig.saveEngineKey(engineId, apiKey);
    }

    clearEngineKey(engineId: string): Promise<Result<void, AppError>> {
        return this.searchConfig.clearEngineKey(engineId);
    }

    setEngineBaseUrl(engineId: string, baseUrl: string): Promise<Result<void, AppError>> {
        return this.searchConfig.setEngineBaseUrl(engineId, baseUrl);
    }

    createCustomEngine(input: CreateCustomEngineInput): Promise<CustomEngineSaveResult> {
        return this.searchConfig.createCustomEngine(input);
    }

    updateCustomEngine(engineId: string, input: UpdateCustomEngineInput): Promise<CustomEngineSaveResult> {
        return this.searchConfig.updateCustomEngine(engineId, input);
    }

    updatePresetOverride(engineId: string, patch: Partial<SearchEngineTemplate>): Promise<CustomEngineSaveResult> {
        return this.searchConfig.updatePresetOverride(engineId, patch);
    }

    resetPresetOverride(engineId: string): Promise<Result<void, AppError>> {
        return this.searchConfig.resetPresetOverride(engineId);
    }

    deleteCustomEngine(engineId: string): Promise<Result<void, AppError>> {
        return this.searchConfig.deleteCustomEngine(engineId);
    }
}
