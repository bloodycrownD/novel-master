/**
 * 搜索引擎配置 IPC 处理器：绑定 main runtime 的 searchConfig store。
 *
 * 凭证口径：key 明文只经 SKSP set，任何返回值不含明文——getConfig
 * 只回配置状态（与 core SearchConfigPublic 同构）。
 * engineId 合法性：引擎 id 已动态化（六预置 / `custom:{nanoid8}` / duckduckgo）。
 * 写路径的校验（模板、明文检测、未知 id、顺序）全部在 core store 内，handler
 * 只做薄转发；store 方法 throw 的失败在编排边界经 formatIpcError 封进
 * IpcResult，renderer 拿到 error.message 即为可展示文案。
 * （v3 拍板 A4：`testEngine` 已整链退役，desktop 无测试搜索入口。）
 */
import type {
    IpcResult,
    SearchClearEngineKeyRequest,
    SearchConfigDto,
    SearchCreateCustomEngineRequest,
    SearchCurlImportResultDto,
    SearchDeleteCustomEngineRequest,
    SearchParseCurlImportRequest,
    SearchResetPresetOverrideRequest,
    SearchSaveEngineKeyRequest,
    SearchSetEnabledRequest,
    SearchSetEngineBaseUrlRequest,
    SearchSetEngineOrderRequest,
    SearchUpdateCustomEngineRequest,
    SearchUpdatePresetOverrideRequest,
} from "../../../../shared/ipc-types.js";
import { CoreServices } from "@novel-master/core/registry";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import { FormatIpcError } from "../ipc-error.js";
import { IpcResults } from "../ipc-result.js";

export const Search = {
    async getConfig(): Promise<IpcResult<SearchConfigDto>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            return IpcResults.from(await rt.searchConfig.readConfig());
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async saveEngineKey(req: SearchSaveEngineKeyRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            return IpcResults.from(await rt.searchConfig.saveEngineKey(req.engineId, req.apiKey));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async clearEngineKey(req: SearchClearEngineKeyRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            return IpcResults.from(await rt.searchConfig.clearEngineKey(req.engineId));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async setEnabled(req: SearchSetEnabledRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            return IpcResults.from(await rt.searchConfig.setEnabled(req.engineId, req.enabled));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async setEngineBaseUrl(req: SearchSetEngineBaseUrlRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            // 空串 = 清除；非法 URL 形状由 core 校验后收进 Err（四期门⑦）
            return IpcResults.from(await rt.searchConfig.setEngineBaseUrl(req.engineId, req.baseUrl));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async setEngineOrder(req: SearchSetEngineOrderRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            // 合法性校验在 core setEngineOrder 内（未知 id / 重复项收进 Err 经 IpcResult 回传）
            return IpcResults.from(await rt.searchConfig.setEngineOrder(req.engineOrder));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async createCustomEngine(req: SearchCreateCustomEngineRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            return IpcResults.from(await rt.searchConfig.createCustomEngine(req));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async updateCustomEngine(req: SearchUpdateCustomEngineRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            const { engineId, ...input } = req;
            return IpcResults.from(await rt.searchConfig.updateCustomEngine(engineId, input));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async deleteCustomEngine(req: SearchDeleteCustomEngineRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            return IpcResults.from(await rt.searchConfig.deleteCustomEngine(req.engineId));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async updatePresetOverride(req: SearchUpdatePresetOverrideRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            return IpcResults.from(await rt.searchConfig.updatePresetOverride(req.engineId, req.patch));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async resetPresetOverride(req: SearchResetPresetOverrideRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            return IpcResults.from(await rt.searchConfig.resetPresetOverride(req.engineId));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    /**
   * curl 导入解析（service-rules §一表 19）：一行转调登记表行 searchParts 的
   * `parseCurlImport`（不走 runtime——纯解析，不写 KKV / SKSP）。
   * 解析失败是合法结局：错误载荷内联 data（同 sort-rule match 先例），不升格 IPC 错误。
   */
    async parseCurlImport(req: SearchParseCurlImportRequest): Promise<IpcResult<SearchCurlImportResultDto>> {
        try {
            const parsed = CoreServices.get("searchPartsService").parseCurlImport(req.text);
            if (parsed.ok) return { ok: true, data: { ok: true, draft: parsed.value } };
            return { ok: true, data: { ok: false, error: parsed.error } };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },
} as const;
