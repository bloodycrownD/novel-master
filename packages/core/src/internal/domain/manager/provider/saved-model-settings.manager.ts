/**
 * 已保存模型设置管理器：上下文窗口、计数模式与采样参数的读取和更新。
 *
 * @module domain/manager/provider/saved-model-settings.manager
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SavedModelSettings, type SavedModelSettingsPatch } from "@/api/model/provider/saved-model-settings.js";
import { SavedModel } from "@/api/model/provider/saved-model.js";
import type { TokenizerOverride } from "@/api/model/tokenizer/tokenizer-override.js";
import { SavedModelSettingsValidator } from "@/internal/domain/component/provider/saved-model-settings.validator.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { SavedModelChanges } from "@/internal/domain/repository/provider/port/saved-model.port.js";

export class SavedModelSettingsManager extends BaseManager {
    protected readonly row = "savedModelSettingsManager";

    private get savedModelRepository() { return this.container.get("savedModelRepository"); }
    private get savedModelManager() { return this.container.get("savedModelManager"); }
    private get defaultSettings() { return this.container.get("defaultSavedModelSettings"); }

    async updateById(savedModelId: string, patch: SavedModelSettingsPatch): Promise<Result<SavedModel, AppError>> {
        return this.transactional(async (self) => {
            const found = await self.savedModelManager.queryValidatedById(savedModelId);
            if (!found.ok) {
                return Result.err(found.error);
            }
            const existing = found.value;
            const windowCheck = SavedModelSettingsValidator.contextWindow(savedModelId, existing.providerId, patch.contextWindowTokens);
            if (!windowCheck.ok) {
                return Result.err(windowCheck.error);
            }
            const counterCheck = SavedModelSettingsValidator.tokenCounterMode(savedModelId, existing.providerId, patch.tokenCounterMode);
            if (!counterCheck.ok) {
                return Result.err(counterCheck.error);
            }
            const merged = SavedModelSettingsValidator.merge(existing.settings, patch);
            if (!merged.ok) {
                return Result.err(merged.error);
            }
            const updatedAtMs = Date.now();
            const updated = new SavedModel({ ...existing, settings: merged.value, updatedAtMs });
            const stored = await self.savedModelRepository.updateByParams(new SavedModelChanges({ id: savedModelId, settings: merged.value, updatedAtMs }));
            if (!stored.ok) {
                return Result.err(stored.error);
            }
            return Result.ok(updated);
        });
    }

    async resetContextWindowById(savedModelId: string): Promise<Result<SavedModel, AppError>> {
        return this.transactional(async (self) => {
            const found = await self.savedModelManager.queryValidatedById(savedModelId);
            if (!found.ok) {
                return Result.err(found.error);
            }
            const defaults = self.defaultSettings.of(found.value.vendorModelId);
            return self.updateById(savedModelId, { contextWindowTokens: defaults.internal.contextWindowTokens });
        });
    }

    async queryContextWindowById(savedModelId: string): Promise<Result<number | null, AppError>> {
        const saved = await this.savedModelRepository.queryById({ id: savedModelId });
        if (!saved.ok) {
            return Result.err(saved.error);
        }
        return Result.ok(saved.value != null ? SavedModelSettings.contextWindowTokens(saved.value.settings) : null);
    }

    async queryTokenCounterModeById(savedModelId: string): Promise<Result<TokenizerOverride, AppError>> {
        const saved = await this.savedModelRepository.queryById({ id: savedModelId });
        if (!saved.ok) {
            return Result.err(saved.error);
        }
        return Result.ok(saved.value != null ? SavedModelSettings.tokenCounterMode(saved.value.settings) : "auto");
    }
}
