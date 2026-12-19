/**
 * Provider CRUD IPC handlers (apiKey → Core providers service).
 */
import type {
    ModelPickerCurrentDto,
    IpcResult,
    ModelListPickerResponse,
    ModelSetCurrentRequest,
    ProviderCreateRequest,
    ProviderDetailDto,
    ProviderEditRequest,
    ProviderIdRequest,
    ProviderListItemDto,
} from "../../../../shared/ipc-types.js";
import { Result } from "@novel-master/core/common";
import { ModelDisplayName } from "@novel-master/core/model/provider";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import { FormatIpcError } from "../format-ipc-error.js";
import { IpcResults } from "../ipc-result.js";

export const Providers = {
    async list(): Promise<IpcResult<ProviderListItemDto[]>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            const listed = await rt.providers.queryAll();
            if (!listed.ok) return IpcResults.err(FormatIpcError.format(listed.error));
            const providers = listed.value;
            const rows: ProviderListItemDto[] = [];
            for (const provider of providers) {
                const saved = await rt.models.queryByParams({ providerId: provider.id });
                if (!saved.ok) return IpcResults.err(FormatIpcError.format(saved.error));
                rows.push({
                    id: provider.id,
                    displayName: provider.displayName,
                    protocol: provider.protocol,
                    baseUrl: provider.baseUrl,
                    isBuiltin: provider.isBuiltin,
                    apiKeyStatus: provider.apiKeyStatus,
                    savedCount: saved.value.length,
                });
            }
            return { ok: true, data: rows };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async get(req: ProviderIdRequest): Promise<IpcResult<ProviderDetailDto>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            const got = await rt.providers.queryById(req.providerId);
            if (!got.ok) return IpcResults.err(FormatIpcError.format(got.error));
            const provider = got.value;
            const all = await rt.providers.queryAll();
            if (!all.ok) return IpcResults.err(FormatIpcError.format(all.error));
            const listed = all.value.find((p) => p.id === req.providerId);
            return {
                ok: true,
                data: {
                    id: provider.id,
                    displayName: provider.displayName,
                    protocol: provider.protocol,
                    baseUrl: provider.baseUrl,
                    isBuiltin: provider.isBuiltin,
                    headers: provider.headers,
                    bodyParams: provider.bodyParams,
                    apiKeyStatus: listed?.apiKeyStatus ?? "not set",
                },
            };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async queryApiKeyByProviderId(req: ProviderIdRequest): Promise<IpcResult<string | null>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            const found = await rt.providers.queryApiKeyByProviderId(req.providerId);
            return found.ok ? { ok: true, data: found.value } : IpcResults.err(FormatIpcError.format(found.error));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async create(req: ProviderCreateRequest): Promise<IpcResult<{ providerId: string }>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            const created = await rt.providers.insert(req);
            if (!created.ok) return IpcResults.err(FormatIpcError.format(created.error));
            return { ok: true, data: { providerId: created.value.id } };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async edit(req: ProviderEditRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            const edited = await rt.providers.update({ ...req, id: req.providerId });
            if (!edited.ok) return IpcResults.err(FormatIpcError.format(edited.error));
            return { ok: true, data: undefined };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    delete(req: ProviderIdRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) {
                return Result.err(built.error);
            }
            const rt = built.value;
            // ⚠️ 归属判定必须发生在 providers.delete 之前：delete 会级联抹掉该 provider 名下
            // 的全部 saved model 行，delete 之后再 getById 恒为 null，reset 永不执行 ⇒
            // currentModelId 悬空固化进新会话 agent_config_json，发消息才抛 INVALID_SAVED_MODEL_ID。
            // 该顺序是 core `DefaultProviderService.deleteById` 里「currentModelId 是软指针、
            // 不参与 SAVED_MODEL_IN_USE 前置拒绝」这条契约的另一半，三调用方
            // （cli/desktop/mobile）必须保持一致，改动任一方须同步复核另外两方。
            const currentModel = await rt.state.getCurrentModelId();
            if (!currentModel.ok) {
                return Result.err(currentModel.error);
            }
            const currentModelId = currentModel.value;
            let clearCurrentModel = false;
            if (currentModelId != null && currentModelId !== "") {
                const saved = await rt.models.queryById(currentModelId);
                if (!saved.ok) {
                    return Result.err(saved.error);
                }
                clearCurrentModel = saved.value?.providerId === req.providerId;
            }
            const deleted = await rt.providers.deleteById(req.providerId);
            if (!deleted.ok) {
                return Result.err(deleted.error);
            }
            const currentProvider = await rt.state.getCurrentProviderId();
            if (!currentProvider.ok) {
                return Result.err(currentProvider.error);
            }
            if (currentProvider.value === req.providerId) {
                const resetProvider = await rt.state.resetCurrentProviderId();
                if (!resetProvider.ok) {
                    return Result.err(resetProvider.error);
                }
            }
            if (clearCurrentModel) {
                const resetModel = await rt.state.resetCurrentModelId();
                if (!resetModel.ok) {
                    return Result.err(resetModel.error);
                }
            }
            return Result.ok(undefined);
        });
    },

    /**
   * 模型选择器行（R19 一行转调）：拼行编排（启用过滤 / duplicate 查重 / zh-CN
   * 排序 / currentModel 开关无关解析与悬空指针省略）已下沉核心
   * `ModelService.queryValidModels`；handler 读当前模型指针传参、
   * 返回值 currentId/currentModel 同名承载进 `ModelListPickerResponse`。
   */
    async modelListPicker(): Promise<IpcResult<ModelListPickerResponse>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            const currentModelId = await rt.state.getCurrentModelId();
            if (!currentModelId.ok) return IpcResults.err(FormatIpcError.format(currentModelId.error));
            const listed = await rt.models.queryValidModels();
            if (!listed.ok) return IpcResults.err(FormatIpcError.format(listed.error));
            const currentId = currentModelId.value ?? undefined;
            let currentModel: ModelPickerCurrentDto | undefined;
            if (currentId != null) {
                // 指针指向的模型已被删除时，currentModel 不带。
                const saved = await rt.models.queryById(currentId);
                if (!saved.ok) return IpcResults.err(FormatIpcError.format(saved.error));
                if (saved.value != null) {
                    const provider = await rt.providers.queryById(saved.value.providerId);
                    if (!provider.ok) return IpcResults.err(FormatIpcError.format(provider.error));
                    currentModel = { savedModelId: saved.value.id, label: ModelDisplayName.format(provider.value.displayName, saved.value.modelName), enabled: saved.value.enabled };
                }
            }
            return { ok: true, data: { rows: listed.value, currentId, ...(currentModel != null ? { currentModel } : {}) } };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    /**
   * 设默认模型（R19 一行转调）：UUID 校验 + 裁决⑦「已关闭的模型不允许设为默认」
   * （错误键 `PROVIDER_MODEL_UNAVAILABLE` 不变）+ 当前模型指针写入，全部在核心
   * `ModelService.setDefaultModel`。
   */
    async modelSetCurrent(req: ModelSetCurrentRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            const set = await rt.models.updateDefaultById(req.savedModelId);
            if (!set.ok) return IpcResults.err(FormatIpcError.format(set.error));
            return { ok: true, data: undefined };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },
} as const;
