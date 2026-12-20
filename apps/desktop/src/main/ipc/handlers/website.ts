/**
 * 网站站点配置 IPC 处理器：绑定 main runtime 的 `websiteService`（核心 `WebsiteService` 端口）。
 *
 * 口径：站点行 CRUD / 换编号 / API Key 写清 / 出厂恢复 / curl 解析都经 `websiteService`
 * 转调，密钥清理与换编号迁移都在核心管理器内完成。`saveSite` 把表单 DTO 归一成
 * `WebsiteSite` 行字段（请求模板先过 `validateRequest` 归一），按新建（`insert`）/ 改配置
 * （`updateByParams`）/ 换编号（`renameById`）三分支落行；行写成功后按表单 `apiKey` 字段调
 * `setApiKey`，那一步失败如实返回给界面（不回滚已写入的行）。
 * OAuth 桌面侧只经 `startOAuth` / `handleOAuthCallback` 两个入口：本文件负责 loopback 回调
 * server（127.0.0.1 随机端口，先起 server 拿 redirectUrl 再调 start）与打开系统浏览器。
 */
import * as nodeHttp from "node:http";
import type { AddressInfo } from "node:net";
import { shell } from "electron";
import type {
    CurlCommandDraft,
    IpcResult,
    WebsiteClearApiKeyRequest,
    WebsiteDeleteSiteRequest,
    WebsiteOAuthStartRequest,
    WebsiteParseCurlImportRequest,
    WebsiteRestorePresetRequest,
    WebsiteSaveSiteRequest,
    WebsiteSetApiKeyRequest,
    WebsiteSiteDto,
} from "../../../../shared/ipc-types.js";
import { WebsiteSite } from "@novel-master/core/model/website";
import { AppError, Result } from "@novel-master/core/common";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import { FormatIpcError } from "../ipc-error.js";
import { IpcResults } from "../ipc-result.js";

/** OAuth 授权全程的等待上限：浏览器侧超过它视为放弃（loopback server 收口、invoke 以失败返回）。 */
const OAUTH_WAIT_TIMEOUT_MS = 5 * 60_000;

/** loopback 回调参数（URL query 的 code / state / error 原样透传给 core handleOAuthCallback）。 */
type WebsiteLoopbackCallback = { readonly code?: string; readonly state?: string; readonly error?: string };

/** loopback 回调 server 句柄：redirectUrl 已定、waitCallback 以首个 /callback 请求收口。 */
interface WebsiteLoopbackHandle {
    readonly redirectUrl: string;
    waitCallback(): Promise<WebsiteLoopbackCallback>;
    close(): Promise<void>;
}

/** OAuth loopback 回调 server：127.0.0.1 随机端口，端口选定后拼 redirectUrl；其余路径 404。 */
// nm-style: keep-local — 持有 node:http server 实例与一次性回调 resolve 的闭包状态，是 OAuth 授权腿的 IO 管线。
const openLoopback = async (): Promise<WebsiteLoopbackHandle> => {
    const server = nodeHttp.createServer();
    await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    const port = (server.address() as AddressInfo).port;
    let deliver: ((callback: WebsiteLoopbackCallback) => void) | null = null;
    const callbackPromise = new Promise<WebsiteLoopbackCallback>((resolve) => {
        deliver = resolve;
    });
    server.on("request", (req, res) => {
        const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
        if (url.pathname !== "/callback") {
            res.writeHead(404);
            res.end();
            return;
        }
        // 回调页固定文案：授权流程在 main 侧继续，浏览器只是中转（错误结果也在 app 内展示）。
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end('<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>nm 授权回调</title></head><body style="font-family:sans-serif;text-align:center;padding-top:80px"><h2>授权回调已完成</h2><p>请返回 Novel Master 查看结果，本页面可以关闭。</p></body></html>');
        deliver?.({ code: url.searchParams.get("code") ?? undefined, state: url.searchParams.get("state") ?? undefined, error: url.searchParams.get("error") ?? undefined });
    });
    return {
        redirectUrl: `http://127.0.0.1:${port}/callback`,
        // nm-style: keep-public — WebsiteLoopbackHandle 契约方法（oauthStart 经接口形态消费），对象字面量实现按名计数看不见调用点。
        waitCallback: () => callbackPromise,
        close: () =>
            new Promise<void>((resolve) => {
                // keep-alive 连接会阻止 close 回调，顺手收割（Node 18.2+）
                server.closeAllConnections();
                server.close(() => resolve());
            }),
    };
};

export const Website = {
    async listSites(): Promise<IpcResult<readonly WebsiteSiteDto[]>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            const listed = await built.value.websiteService.queryByParams({});
            if (!listed.ok) return Result.err(listed.error);
            return Result.ok(listed.value.map((site) => ({
                id: site.id,
                displayName: site.displayName,
                description: site.description,
                enabled: site.enabled,
                authType: site.authType,
                request: site.request,
                apiKeyHeader: site.config.apiKeyHeader,
                hasApiKey: site.hasApiKey,
                authorized: site.authorized,
                runnable: site.runnable,
                createdAtMs: site.createdAtMs,
                updatedAtMs: site.updatedAtMs,
            })));
        });
    },

    async saveSite(req: WebsiteSaveSiteRequest): Promise<IpcResult<{ readonly siteId: string }>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            const websiteService = built.value.websiteService;
            const id = req.id.trim();
            const validatedRequest = websiteService.validateRequest(req.request);
            if (!validatedRequest.ok) return Result.err(validatedRequest.error);
            const site = new WebsiteSite(id, req.displayName.trim(), req.description.trim(), req.enabled, req.authType, validatedRequest.value).with({ config: { apiKeyHeader: req.apiKeyHeader?.trim() || undefined } });
            const previousId = req.previousId?.trim();
            if (previousId !== undefined && previousId !== "" && previousId !== id) {
                const renamed = await websiteService.renameById(previousId, site);
                if (!renamed.ok) return Result.err(renamed.error);
            } else if (req.create === true) {
                const inserted = await websiteService.insert(site);
                if (!inserted.ok) return Result.err(inserted.error);
            } else {
                const updated = await websiteService.updateByParams({ id, displayName: site.displayName, description: site.description, enabled: site.enabled, authType: site.authType, config: site.config, request: site.request, updatedAtMs: Date.now() });
                if (!updated.ok) return Result.err(updated.error);
            }
            const apiKey = req.apiKey?.trim() ?? "";
            if (req.authType === "apiKey" && apiKey !== "") {
                const saved = await websiteService.setApiKey(id, apiKey);
                if (!saved.ok) return Result.err(saved.error);
            }
            return Result.ok({ siteId: id });
        });
    },

    async deleteSite(req: WebsiteDeleteSiteRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            const removed = await built.value.websiteService.deleteByParams({ id: req.siteId });
            if (!removed.ok) return Result.err(removed.error);
            return Result.ok(undefined);
        });
    },

    async setApiKey(req: WebsiteSetApiKeyRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            return built.value.websiteService.setApiKey(req.siteId, req.apiKey);
        });
    },

    async clearApiKey(req: WebsiteClearApiKeyRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            return built.value.websiteService.clearApiKey(req.siteId);
        });
    },

    async restorePreset(req: WebsiteRestorePresetRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            return built.value.websiteService.restorePreset(req.siteId);
        });
    },

    async parseCurlImport(req: WebsiteParseCurlImportRequest): Promise<IpcResult<CurlCommandDraft>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            return built.value.websiteService.parseCurlImport(req.text);
        });
    },

    /**
     * 发起 OAuth 授权：先起 loopback server 拿 redirectUrl，再调 `startOAuth`；拿到
     * authorizeUrl 后 main 侧 shell.openExternal 打开系统浏览器。invoke 挂起至回调完成——
     * 返回值即授权成败（浏览器打不开 / 等待 / 交换任一环失败都以 err 收口）。
     */
    async oauthStart(req: WebsiteOAuthStartRequest): Promise<IpcResult<{ readonly authorizeUrl: string }>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            const loopback = await openLoopback();
            let waitTimer: NodeJS.Timeout | undefined;
            const timeoutPromise = new Promise<never>((_, reject) => {
                waitTimer = setTimeout(() => reject(new AppError("INFRA_VALIDATION_FAILED", { detail: `授权等待超时（${Math.round(OAUTH_WAIT_TIMEOUT_MS / 60_000)} 分钟），请重新发起授权` })), OAUTH_WAIT_TIMEOUT_MS);
                waitTimer?.unref();
            });
            try {
                const started = await rt.websiteService.startOAuth(req.siteId, loopback.redirectUrl);
                // nm-style: keep-branch — 多步 OAuth 编排的错误提前返回，保持主流程平铺。
                if (!started.ok) return { ok: false, error: FormatIpcError.format(started.error) };
                await shell.openExternal(started.value.authorizeUrl);
                const callback = await Promise.race([loopback.waitCallback(), timeoutPromise]);
                const handled = await rt.websiteService.handleOAuthCallback(req.siteId, callback);
                if (!handled.ok) return { ok: false, error: FormatIpcError.format(handled.error) };
                return IpcResults.ok({ authorizeUrl: started.value.authorizeUrl });
            } finally {
                clearTimeout(waitTimer);
                await loopback.close();
            }
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },
} as const;
