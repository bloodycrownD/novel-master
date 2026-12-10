/**
 * Provider model IPC handlers — fetch, save, sampling settings.
 */
import { SavedModelDisplayName } from "@novel-master/core/model/provider";
import type { SavedModel } from "@novel-master/core/model/provider";
import { type AppError, Result } from "@novel-master/core/common";
import type {
    IpcResult,
    ProviderModelSavedDetailDto,
    ProviderModelSavedDto,
    ProviderModelSuggestionDto,
    ProviderModelsDeleteSavedRequest,
    ProviderModelsEditSavedRequest,
    ProviderModelsFetchRequest,
    ProviderModelsGetSavedRequest,
    ProviderModelsResetContextWindowRequest,
    ProviderModelsSaveRequest,
    ProviderModelsSavedListRequest,
    ProviderModelsSetEnabledRequest,
    ProviderModelsUpdateSettingsRequest,
} from "../../../../shared/ipc-types.js";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import type { DesktopNovelMasterRuntime } from "../../runtime/desktop-runtime-singleton.js";
import { FormatIpcError } from "../ipc-error.js";
import { IpcResults } from "../ipc-result.js";

function toSavedDetailDto(model: SavedModel, providerDisplayName: string): ProviderModelSavedDetailDto {
    return {
        id: model.id,
        providerId: model.providerId,
        vendorModelId: model.vendorModelId,
        modelName: model.modelName,
        displayName: SavedModelDisplayName.format(providerDisplayName, model.modelName),
        settings: model.settings,
        enabled: model.enabled,
        createdAtMs: model.createdAtMs,
        updatedAtMs: model.updatedAtMs,
    };
}

async function resolveProviderDisplayName(rt: DesktopNovelMasterRuntime, providerId: string): Promise<Result<string, AppError>> {
    const provider = await rt.providers.get(providerId);
    if (!provider.ok) return Result.err(provider.error);
    return Result.ok(provider.value.displayName);
}

export const ProviderModels = {
    async savedList(req: ProviderModelsSavedListRequest): Promise<IpcResult<ProviderModelSavedDto[]>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            const providerDisplayName = await resolveProviderDisplayName(rt, req.providerId);
            if (!providerDisplayName.ok) return IpcResults.err(FormatIpcError.format(providerDisplayName.error));
            const saved = await (req.enabledOnly ? rt.providerModels.selectableList(req.providerId) : rt.providerModels.savedList(req.providerId));
            if (!saved.ok) return IpcResults.err(FormatIpcError.format(saved.error));
            return {
                ok: true,
                data: saved.value.map((model) => ({
                    id: model.id,
                    vendorModelId: model.vendorModelId,
                    modelName: model.modelName,
                    displayName: SavedModelDisplayName.format(providerDisplayName.value, model.modelName),
                    enabled: model.enabled,
                })),
            };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    /**
   * 拉取并保存模型列表（service-rules §二取消定案）。
   *
   * 编排（60s deadline、`ABORT_KEY.providerModels(providerId)` 独占登记 / finally
   * 反注册、请求前后检查点）已下沉核心 `ProviderModelService.fetch`：handler 传
   * cancel 参数现值 `{timeoutMs: 60_000, exclusive: true}`（独占 claim 冲突 →
   * `PROVIDER_MODELS_IN_FLIGHT`，缺省错误逐字不变）。取消沿 AbortError 异常通道
   * 上行，由下方 catch 经 FormatIpcError 映射 IPC_ABORTED——与旧 RunScope
   * cancelled 分支同语义。
   */
    async fetch(req: ProviderModelsFetchRequest): Promise<IpcResult<void>> {
        const built = await DesktopRuntimeSingleton.get();
        if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
        const rt = built.value;
        try {
            const fetched = await rt.providerModels.fetch(req.providerId, undefined, { timeoutMs: 60_000, exclusive: true });
            if (!fetched.ok) return IpcResults.err(FormatIpcError.format(fetched.error));
            return { ok: true, data: undefined };
        } catch (err) {
            // 取消（AbortError）/业务失败/未知异常统一转码（error-matrix-final：
            // formatIpcError 对 abort-like 映射 IPC_ABORTED）。
            return IpcResults.err(FormatIpcError.format(err));
        }
    },

    async suggestList(req: ProviderModelsSavedListRequest): Promise<IpcResult<ProviderModelSuggestionDto[]>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            const suggestions = await rt.providerModels.suggestList(req.providerId);
            if (!suggestions.ok) return IpcResults.err(FormatIpcError.format(suggestions.error));
            const rows = suggestions.value.map((m) => ({
                vendorModelId: m.vendorModelId,
                displayName: m.displayName?.trim() || m.vendorModelId,
                stale: m.stale,
            }));
            return { ok: true, data: rows };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async save(req: ProviderModelsSaveRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            const savedModel = await rt.providerModels.save(req.providerId, req.vendorModelId, req.modelName);
            if (!savedModel.ok) return IpcResults.err(FormatIpcError.format(savedModel.error));
            return { ok: true, data: undefined };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async setEnabled(req: ProviderModelsSetEnabledRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            const updated = await rt.providerModels.setEnabled(req.savedModelId, req.enabled);
            if (!updated.ok) return IpcResults.err(FormatIpcError.format(updated.error));
            return { ok: true, data: undefined };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async editSaved(req: ProviderModelsEditSavedRequest): Promise<IpcResult<ProviderModelSavedDetailDto>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            const updated = await rt.providerModels.editSaved(req.savedModelId, req.modelName);
            if (!updated.ok) return IpcResults.err(FormatIpcError.format(updated.error));
            const providerDisplayName = await resolveProviderDisplayName(rt, updated.value.providerId);
            if (!providerDisplayName.ok) return IpcResults.err(FormatIpcError.format(providerDisplayName.error));
            return { ok: true, data: toSavedDetailDto(updated.value, providerDisplayName.value) };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async deleteSaved(req: ProviderModelsDeleteSavedRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            if (req.providerId != null) {
                const saved = await rt.providerModels.getSavedById(req.savedModelId);
                if (!saved.ok) return IpcResults.err(FormatIpcError.format(saved.error));
                if (saved.value != null && saved.value.providerId !== req.providerId) {
                    return {
                        ok: false,
                        error: {
                            code: "PROVIDER_MODEL_MISMATCH",
                            message: "模型不属于当前服务商",
                        },
                    };
                }
            }
            const deleted = await rt.providerModels.deleteSaved(req.savedModelId);
            if (!deleted.ok) return IpcResults.err(FormatIpcError.format(deleted.error));
            return { ok: true, data: undefined };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async getSaved(req: ProviderModelsGetSavedRequest): Promise<IpcResult<ProviderModelSavedDetailDto | null>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            const saved = await rt.providerModels.getSavedById(req.savedModelId);
            if (!saved.ok) return IpcResults.err(FormatIpcError.format(saved.error));
            if (saved.value == null) {
                return { ok: true, data: null };
            }
            const providerDisplayName = await resolveProviderDisplayName(rt, saved.value.providerId);
            if (!providerDisplayName.ok) return IpcResults.err(FormatIpcError.format(providerDisplayName.error));
            return { ok: true, data: toSavedDetailDto(saved.value, providerDisplayName.value) };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async updateSettings(req: ProviderModelsUpdateSettingsRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            const patch: Parameters<typeof rt.providerModels.updateSettings>[1] = {
                ...(req.contextWindowTokens != null ? { contextWindowTokens: req.contextWindowTokens } : {}),
                ...(req.tokenCounterMode != null ? { tokenCounterMode: req.tokenCounterMode as "auto" } : {}),
                ...(req.sampling != null ? { sampling: req.sampling as Parameters<typeof rt.providerModels.updateSettings>[1]["sampling"] } : {}),
                ...(req.thinkingLevel != null ? { thinkingLevel: req.thinkingLevel } : {}),
            };
            const updated = await rt.providerModels.updateSettings(req.savedModelId, patch);
            if (!updated.ok) return IpcResults.err(FormatIpcError.format(updated.error));
            return { ok: true, data: undefined };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async resetContextWindow(req: ProviderModelsResetContextWindowRequest): Promise<IpcResult<ProviderModelSavedDetailDto>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            const updated = await rt.providerModels.resetContextWindowToDefault(req.savedModelId);
            if (!updated.ok) return IpcResults.err(FormatIpcError.format(updated.error));
            const providerDisplayName = await resolveProviderDisplayName(rt, updated.value.providerId);
            if (!providerDisplayName.ok) return IpcResults.err(FormatIpcError.format(providerDisplayName.error));
            return { ok: true, data: toSavedDetailDto(updated.value, providerDisplayName.value) };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },
} as const;

