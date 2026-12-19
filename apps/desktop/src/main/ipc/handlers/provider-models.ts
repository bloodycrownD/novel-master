/**
 * Provider model IPC handlers — fetch, save, sampling settings.
 */
import { SavedModelDisplayName } from "@novel-master/core/model/provider";
import type { SavedModel } from "@novel-master/core/model/provider";
import { AbortError, type AppError, Result, type InFlightRequest } from "@novel-master/core/common";
import type {
    IpcResult,
    ProviderModelSavedDetailDto,
    ProviderModelSavedDto,
    ProviderModelFetchedDto,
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

type ProviderModelFetchRequest = InFlightRequest<ProviderModelFetchedDto[]>;

/** 各服务商在途的模型拉取；统一取消入口按服务商编号找到它并终止，结束后移除。 */
interface ProviderModelFetchRequestsTable {
    readonly byProvider: Map<string, ProviderModelFetchRequest>;
    hold(providerId: string, request: ProviderModelFetchRequest): void;
    abort(providerId: string): void;
}

export const ProviderModelFetchRequests: ProviderModelFetchRequestsTable = {
    byProvider: new Map<string, ProviderModelFetchRequest>(),
    hold(providerId: string, request: ProviderModelFetchRequest): void {
        this.byProvider.set(providerId, request);
        void request.result.finally(() => this.byProvider.delete(providerId));
    },
    abort(providerId: string): void {
        this.byProvider.get(providerId)?.abort();
    },
};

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

    /** 拉取模型列表：名单直接返回给界面，不落库。 */
    async fetch(req: ProviderModelsFetchRequest): Promise<IpcResult<ProviderModelFetchedDto[]>> {
        const built = await DesktopRuntimeSingleton.get();
        if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
        const request = await built.value.providerModels.fetch(req.providerId);
        ProviderModelFetchRequests.hold(req.providerId, request);
        const outcome = await request.result;
        if (outcome.kind === "completed") {
            return { ok: true, data: outcome.value };
        }
        if (outcome.kind === "failed") {
            return IpcResults.err(FormatIpcError.format(outcome.error));
        }
        return IpcResults.err(FormatIpcError.format(AbortError.create()));
    },

    async save(req: ProviderModelsSaveRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            const savedModel = await rt.providerModels.save({ providerId: req.providerId, vendorModelId: req.vendorModelId, modelName: req.modelName });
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

