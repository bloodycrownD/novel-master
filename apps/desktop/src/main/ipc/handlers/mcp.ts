/**
 * MCP 配置 IPC 处理器：绑定 main runtime 的 `mcpService`（核心 `McpService` 端口，两端唯一入口）。
 *
 * 口径：行 CRUD / 工具状态 / 换编号 / 密钥与 OAuth / 连接面都经 `mcpService` 转调，镜像刷新、
 * 连接作废、密钥迁移都在核心管理器内完成。保存（`saveServer`）把表单 DTO 归一成
 * `McpServer` 行字段，按新建（`insert`）/ 改配置（`updateByParams`）/ 换编号（`renameById`）
 * 三分支落行；行写成功后再按表单令牌字段调 `setBearerKey` / `clearBearerKey`，令牌那步失败
 * 如实返回给界面（不回滚已写入的行）。
 * 工具启停读服务器行的 `tools` 状态（没记录的按启用）；`toolList` 只读连接管理器的工具缓存，
 * 不触发任何请求。OAuth 桌面侧只经 `startOAuth` / `handleOAuthCallback` 两个入口——本文件负责
 * loopback 回调 server（127.0.0.1 随机端口，先起 server 拿到 redirectUrl 再调 start）与打开
 * 系统浏览器（拿到 authorizeUrl 后 shell.openExternal），授权成功后的旧缓存作废在核心回调
 * 成员内部，连接由界面拿到成功结果后另调 connect 编排、失败经状态查询的 `failure.detail` 呈现。
 *
 * 服务方法抛出的未知异常在边界经 `IpcResults.from` / catch 收进 `IpcResult`；已知失败沿
 * `Result` 上行、就地短路。
 */
import * as nodeHttp from "node:http";
import type { AddressInfo } from "node:net";
import { shell } from "electron";
import type {
    IpcResult,
    McpDeleteServerRequest,
    McpOAuthStartRequest,
    McpOAuthStatusesDto,
    McpSaveServerRequest,
    McpSetToolDisabledRequest,
    McpConnectRequest,
    McpToolListRequest,
    McpToolRowDto,
} from "../../../../shared/ipc-types.js";
import { MCP_DEFAULT_TIMEOUT_MS, MCP_MIN_TIMEOUT_MS, McpSecretRefs, McpServer, McpServerRules, type McpServerStatus } from "@novel-master/core/model/mcp";
import { AppError, Result } from "@novel-master/core/common";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import { FormatIpcError } from "../ipc-error.js";
import { IpcResults } from "../ipc-result.js";

/** OAuth 授权全程的等待上限：浏览器侧超过它视为放弃（loopback server 收口、invoke 以失败返回）。 */
const OAUTH_WAIT_TIMEOUT_MS = 5 * 60_000;

/** loopback 回调参数（URL query 的 code / state / error 原样透传给 core handleOAuthCallback）。 */
type McpLoopbackCallback = { readonly code?: string; readonly state?: string; readonly error?: string };

/** loopback 回调 server 句柄：redirectUrl 已定、waitCallback 以首个 /callback 请求收口。 */
interface McpLoopbackHandle {
    readonly redirectUrl: string;
    waitCallback(): Promise<McpLoopbackCallback>;
    close(): Promise<void>;
}

/** OAuth loopback 回调 server（spec §八）：127.0.0.1 随机端口，端口选定后拼 redirectUrl；其余路径 404。 */
// nm-style: keep-local — 持有 node:http server 实例与一次性回调 resolve 的闭包状态，是 OAuth 授权腿的 IO 管线。
const openLoopback = async (): Promise<McpLoopbackHandle> => {
    const server = nodeHttp.createServer();
    await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    const port = (server.address() as AddressInfo).port;
    let deliver: ((callback: McpLoopbackCallback) => void) | null = null;
    const callbackPromise = new Promise<McpLoopbackCallback>((resolve) => {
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
        // nm-style: keep-public — McpLoopbackHandle 契约方法（oauthStart 经接口形态消费），对象字面量实现按名计数看不见调用点。
        waitCallback: () => callbackPromise,
        close: () =>
            new Promise<void>((resolve) => {
                // keep-alive 连接会阻止 close 回调，顺手收割（Node 18.2+）
                server.closeAllConnections();
                server.close(() => resolve());
            }),
    };
};

export const Mcp = {
    async listServers(): Promise<IpcResult<readonly McpServer[]>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            return built.value.mcpService.queryByParams({});
        });
    },

    async saveServer(req: McpSaveServerRequest): Promise<IpcResult<{ readonly serverId: string; readonly oauthMigrated?: boolean }>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            const mcpService = built.value.mcpService;
            const id = req.id.trim();
            if (McpServerRules.isValidId(id)) {
                let timeoutMs = MCP_DEFAULT_TIMEOUT_MS;
                if (req.timeoutMs != null && Number.isFinite(req.timeoutMs) && req.timeoutMs > 0) {
                    timeoutMs = Math.max(MCP_MIN_TIMEOUT_MS, Math.trunc(req.timeoutMs));
                }
                const secretRef = req.authType === "bearer" ? McpSecretRefs.bearer(id) : null;
                const server = new McpServer(id, req.description.trim(), req.enabled !== false, req.transportType, req.url.trim(), req.authType, secretRef, { timeoutMs });
                const previousId = req.previousId?.trim();
                let oauthMigrated: boolean | undefined;
                if (previousId != null && previousId !== "" && previousId !== id) {
                    const outcome = await mcpService.renameById(previousId, server);
                    if (!outcome.ok) return Result.err(outcome.error);
                    oauthMigrated = outcome.value.oauthMigrated;
                } else if (req.create === true) {
                    const inserted = await mcpService.insert(server);
                    if (!inserted.ok) return Result.err(inserted.error);
                } else {
                    const updated = await mcpService.updateByParams({ id, description: server.description, enabled: server.enabled, transportType: server.transportType, url: server.url, authType: server.authType, secretRef: server.secretRef, settings: server.settings, updatedAtMs: Date.now() });
                    if (!updated.ok) return Result.err(updated.error);
                }
                if (req.authType === "bearer" && req.bearerToken !== undefined) {
                    const bearerToken = req.bearerToken.trim();
                    let tokenWritten: Result<void, AppError>;
                    if (bearerToken === "") {
                        tokenWritten = await mcpService.clearBearerKey(id);
                    } else {
                        tokenWritten = await mcpService.setBearerKey(id, bearerToken);
                    }
                    if (!tokenWritten.ok) return Result.err(tokenWritten.error);
                }
                return Result.ok(oauthMigrated === undefined ? { serverId: id } : { serverId: id, oauthMigrated });
            }
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: "ID 只能使用英文字母、数字和下划线" }));
        });
    },

    async deleteServer(req: McpDeleteServerRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            // 删除的连接作废与密钥清理都在核心服务内完成（写成功刷镜像 + 作废连接）。
            return built.value.mcpService.deleteById(req.serverId);
        });
    },

    /** 连接一次并等结果（作废旧缓存；失败原因在 `failure.detail` 原文透出）。停用的服务器不联网，直接返回当前状态。保存后连、测试连接、列表菜单都调它。 */
    async connect(req: McpConnectRequest): Promise<IpcResult<McpServerStatus>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            return Result.ok(await built.value.mcpService.connect(req.serverId));
        });
    },

    /** 进页面触发：对从未尝试 / 已断开的服务器后台发起一轮连接；等本轮尝试结束后返回（管理器永不 reject）。 */
    async connectUnconnected(): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            await built.value.mcpService.connectUnconnected();
            return Result.ok(undefined);
        });
    },

    async listServerStatuses(): Promise<IpcResult<readonly McpServerStatus[]>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            return Result.ok(built.value.mcpService.serverStatuses());
        });
    },

    /**
     * 详情页「工具」卡的行清单：经 serverTools 原样读该 server 的缓存，只读缓存不触发请求。
     * 不能用装配面的 cachedTools——它的出口滤掉了被关掉的工具，拿它当行清单，关掉的工具会从卡上消失、没法再打开。
     * 禁用位读服务器行的 `tools` 状态（没记录的按启用）。
     */
    async toolList(req: McpToolListRequest): Promise<IpcResult<readonly McpToolRowDto[]>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            const mcpService = built.value.mcpService;
            const found = await mcpService.queryById({ id: req.serverId });
            if (!found.ok) return Result.err(found.error);
            const tools = found.value?.tools ?? {};
            const cached = mcpService.serverTools(req.serverId);
            return Result.ok(cached.map((entry) => ({ toolName: entry.toolName, toolDescription: entry.toolDescription, disabled: tools[entry.toolName]?.status === "disabled" })));
        });
    },

    /** 每工具启停：写服务器行工具状态；过滤发生在 cachedTools 出口，被关的工具下一次装配自然不注册进 agent，无需重连。 */
    async setToolDisabled(req: McpSetToolDisabledRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            return built.value.mcpService.updateToolStatus(req.serverId, req.toolName, req.disabled ? "disabled" : "enabled");
        });
    },

    /**
     * 发起 OAuth 授权：先起 loopback server 拿 redirectUrl，再调 `startOAuth`
     * （start 不负责选端口，spec §八端口时序）；拿到 authorizeUrl 后 main 侧
     * shell.openExternal 打开系统浏览器。invoke 挂起至回调完成——返回值即授权
     * 成败（浏览器打不开 / 等待 / 交换任一环失败都以 err 收口）。授权成功只作废
     * 旧缓存即返回（处理器只做原子操作），连接由界面另调 `connect` 编排。
     */
    async oauthStart(req: McpOAuthStartRequest): Promise<IpcResult<{ readonly authorizeUrl: string }>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            const loopback = await openLoopback();
            // 等待上限：到点以失败收口（loopback server 在 finally 里关闭，invoke 不无限挂起）。
            let waitTimer: NodeJS.Timeout | undefined;
            const timeoutPromise = new Promise<never>((_, reject) => {
                waitTimer = setTimeout(() => reject(new AppError("INFRA_VALIDATION_FAILED", { detail: `授权等待超时（${Math.round(OAUTH_WAIT_TIMEOUT_MS / 60_000)} 分钟），请重新发起授权` })), OAUTH_WAIT_TIMEOUT_MS);
                waitTimer?.unref();
            });
            try {
                const started = await rt.mcpService.startOAuth(req.serverId, loopback.redirectUrl);
                if (!started.ok) return { ok: false, error: FormatIpcError.format(started.error) };
                // 浏览器由 main 侧打开（spec §八桌面口径）；openExternal 的 reject 走 catch
                // 立即收口，不让用户对着 5 分钟超时干等。
                await shell.openExternal(started.value.authorizeUrl);
                const callback = await Promise.race([loopback.waitCallback(), timeoutPromise]);
                const handled = await rt.mcpService.handleOAuthCallback(req.serverId, callback);
                if (!handled.ok) return { ok: false, error: FormatIpcError.format(handled.error) };
                // 授权成功即存好令牌；旧缓存的作废由核心授权回调成员内部完成（处理器不再手工补刀）。
                // 连接是另一个原子操作（Mcp.connect），由界面拿到成功结果后自己编排——这里不连。
                return IpcResults.ok({ authorizeUrl: started.value.authorizeUrl });
            } finally {
                clearTimeout(waitTimer);
                await loopback.close();
            }
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async oauthStatuses(): Promise<IpcResult<McpOAuthStatusesDto>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return Result.err(built.error);
            // 授权态一行读口：oauth 鉴权 server 过滤与密钥管理器单键 JSON 的容错解析
            // （缺失 / 损坏按未授权）都住核心服务；这里只把行形状折回 IPC DTO（Record<string, boolean>）。
            const states = await built.value.mcpService.oauthStates();
            if (!states.ok) return Result.err(states.error);
            return Result.ok(Object.fromEntries(states.value.map((state) => [state.serverId, state.authorized] as const)));
        });
    },
} as const;
