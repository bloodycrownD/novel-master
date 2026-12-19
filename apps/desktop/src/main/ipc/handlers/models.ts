/**
 * Provider model IPC handlers — fetch, save, sampling settings.
 */
import { ModelDisplayName } from "@novel-master/core/model/provider";
import type { Model } from "@novel-master/core/model/provider";
import { AbortError, type AppError, Result, type InFlightRequest } from "@novel-master/core/common";
import type {
    IpcResult,
    ModelDetailDto,
    ModelDto,
    ModelFetchedDto,
    ModelsDeleteSavedRequest,
    ModelsEditSavedRequest,
    ModelsFetchRequest,
    ModelsGetRequest,
    ModelsResetContextWindowRequest,
    ModelsSaveRequest,
    ModelsListRequest,
    ModelsSetEnabledRequest,
    ModelsUpdateSettingsRequest,
} from "../../../../shared/ipc-types.js";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import type { DesktopNovelMasterRuntime } from "../../runtime/desktop-runtime-singleton.js";
import { FormatIpcError } from "../ipc-error.js";
import { IpcResults } from "../ipc-result.js";

type ModelFetchRequest = InFlightRequest<ModelFetchedDto[]>;

/** 各服务商在途的模型拉取；统一取消入口按服务商编号找到它并终止，结束后移除。 */
interface ModelFetchRequestsTable {
    readonly byProvider: Map<string, ModelFetchRequest>;
    hold(providerId: string, request: ModelFetchRequest): void;
    abort(providerId: string): void;
}

export const ModelFetchRequests: ModelFetchRequestsTable = {
    byProvider: new Map<string, ModelFetchRequest>(),
    hold(providerId: string, request: ModelFetchRequest): void {
        this.byProvider.set(providerId, request);
        void request.result.finally(() => this.byProvider.delete(providerId));
    },
    abort(providerId: string): void {
        this.byProvider.get(providerId)?.abort();
    },
};

function toSavedDetailDto(model: Model, providerDisplayName: string): ModelDetailDto {
    return {
        id: model.id,
        providerId: model.providerId,
        vendorModelId: model.vendorModelId,
        modelName: model.modelName,
        displayName: ModelDisplayName.format(providerDisplayName, model.modelName),
        settings: model.settings,
        enabled: model.enabled,
        createdAtMs: model.createdAtMs,
        updatedAtMs: model.updatedAtMs,
    };
}

async function resolveProviderDisplayName(rt: DesktopNovelMasterRuntime, providerId: string): Promise<Result<string, AppError>> {
    const provider = await rt.providers.queryById(providerId);
    if (!provider.ok) return Result.err(provider.error);
    return Result.ok(provider.value.displayName);
}

export const Models = {
    async list(req: ModelsListRequest): Promise<IpcResult<ModelDto[]>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            const providerDisplayName = await resolveProviderDisplayName(rt, req.providerId);
            if (!providerDisplayName.ok) return IpcResults.err(FormatIpcError.format(providerDisplayName.error));
            const saved = await (req.enabledOnly ? rt.models.queryByParams({ providerId: req.providerId, enabled: true }) : rt.models.queryByParams({ providerId: req.providerId }));
            if (!saved.ok) return IpcResults.err(FormatIpcError.format(saved.error));
            return {
                ok: true,
                data: saved.value.map((model) => ({
                    id: model.id,
                    vendorModelId: model.vendorModelId,
                    modelName: model.modelName,
                    displayName: ModelDisplayName.format(providerDisplayName.value, model.modelName),
                    enabled: model.enabled,
                })),
            };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    /** 拉取模型列表：名单直接返回给界面，不落库。 */
    async fetch(req: ModelsFetchRequest): Promise<IpcResult<ModelFetchedDto[]>> {
        const built = await DesktopRuntimeSingleton.get();
        if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
        const request = await built.value.models.fetchByProviderId(req.providerId);
        ModelFetchRequests.hold(req.providerId, request);
        const outcome = await request.result;
        if (outcome.kind === "completed") {
            return { ok: true, data: outcome.value };
        }
        if (outcome.kind === "failed") {
            return IpcResults.err(FormatIpcError.format(outcome.error));
        }
        return IpcResults.err(FormatIpcError.format(AbortError.create()));
    },

    async save(req: ModelsSaveRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            const savedModel = await rt.models.insert({ providerId: req.providerId, vendorModelId: req.vendorModelId, modelName: req.modelName });
            if (!savedModel.ok) return IpcResults.err(FormatIpcError.format(savedModel.error));
            return { ok: true, data: undefined };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async setEnabled(req: ModelsSetEnabledRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            const updated = await rt.models.updateByParams({ savedModelId: req.savedModelId, enabled: req.enabled });
            if (!updated.ok) return IpcResults.err(FormatIpcError.format(updated.error));
            return { ok: true, data: undefined };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async editName(req: ModelsEditSavedRequest): Promise<IpcResult<ModelDetailDto>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            const updated = await rt.models.updateByParams({ savedModelId: req.savedModelId, modelName: req.modelName });
            if (!updated.ok) return IpcResults.err(FormatIpcError.format(updated.error));
            const providerDisplayName = await resolveProviderDisplayName(rt, updated.value.providerId);
            if (!providerDisplayName.ok) return IpcResults.err(FormatIpcError.format(providerDisplayName.error));
            return { ok: true, data: toSavedDetailDto(updated.value, providerDisplayName.value) };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async delete(req: ModelsDeleteSavedRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            if (req.providerId != null) {
                const saved = await rt.models.queryById(req.savedModelId);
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
            const deleted = await rt.models.deleteById(req.savedModelId);
            if (!deleted.ok) return IpcResults.err(FormatIpcError.format(deleted.error));
            return { ok: true, data: undefined };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async getSaved(req: ModelsGetRequest): Promise<IpcResult<ModelDetailDto | null>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            const saved = await rt.models.queryById(req.savedModelId);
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

    async updateSettings(req: ModelsUpdateSettingsRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            const patch: NonNullable<Parameters<typeof rt.models.updateByParams>[0]["settings"]> = {
                ...(req.contextWindowTokens != null ? { contextWindowTokens: req.contextWindowTokens } : {}),
                ...(req.tokenCounterMode != null ? { tokenCounterMode: req.tokenCounterMode as "auto" } : {}),
                ...(req.sampling != null ? { sampling: req.sampling as (typeof patch)["sampling"] } : {}),
                ...(req.thinkingLevel != null ? { thinkingLevel: req.thinkingLevel } : {}),
            };
            const updated = await rt.models.updateByParams({ savedModelId: req.savedModelId, settings: patch });
            if (!updated.ok) return IpcResults.err(FormatIpcError.format(updated.error));
            return { ok: true, data: undefined };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async resetContextWindow(req: ModelsResetContextWindowRequest): Promise<IpcResult<ModelDetailDto>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const rt = built.value;
            const updated = await rt.models.updateByParams({ savedModelId: req.savedModelId, resetContextWindow: true });
            if (!updated.ok) return IpcResults.err(FormatIpcError.format(updated.error));
            const providerDisplayName = await resolveProviderDisplayName(rt, updated.value.providerId);
            if (!providerDisplayName.ok) return IpcResults.err(FormatIpcError.format(providerDisplayName.error));
            return { ok: true, data: toSavedDetailDto(updated.value, providerDisplayName.value) };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },
} as const;

