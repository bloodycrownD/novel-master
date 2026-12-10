/**
 * MCP 配置 IPC 处理器：绑定 main runtime 的 mcpConfig / mcp.connections / mcpOAuth。
 *
 * 口径（mcp-connect-model，service-rules §二 R13）：配置面整体转调核心 `McpConfigService`
 * ——saveServer 的校验 / create·原地·换 ID 三分支 / bearer 写入时机（新建在 create 后、
 * 换 ID 在回滚链内、原地先写后存）/ 连接 invalidate 全住核心管理器，这里一行转调
 * `upsertServer`；list / remove / setToolDisabled 沿用同名成员（写成功刷镜像、作废连接
 * 都在服务内）；授权态经 `oauthStates` 读 SKSP 单键（缺失 / 损坏 JSON 按未授权的容错
 * 解析在服务内），工具禁用位经 `disabledToolsSync` 镜像读口（装配期 `prime` + 写成功
 * 必刷，行为红线 R2）。
 * 连接面（connect / connectUnconnected / serverStatuses / serverTools）同样经 `mcpConfig`
 * 的同名成员一行转调——连接管理器是有状态运行时对象，不再经运行时契约暴露给处理器。
 * 「测试连接」与启用保存的自动连接 = `connect(id)`（作废缓存后连接并等结果，状态与
 * 错误原文的唯一读取面，detail 原文透出）；进页面的一轮自动连接 = `connectUnconnected`；
 * `toolList` 只读连接管理器的工具缓存，不触发任何请求；OAuth 桌面侧只经 `McpOAuth.start` /
 * `handleCallback` 两个入口——本文件负责 loopback 回调 server（127.0.0.1 随机端口，先起
 * server 拿到 redirectUrl 再调 start）与打开系统浏览器（拿到 authorizeUrl 后
 * shell.openExternal），授权成功的旧缓存作废在核心回调成员内部，连接由界面拿到成功结果后
 * 另调 connect 编排、失败经状态查询的 `failure.detail` 呈现，不自己拼 token 请求。
 *
 * 服务方法 throw 的失败（SKSP / KKV infra）在处理器边界经 FormatIpcError 收进
 * IpcResult；服务方法自身的已知失败沿 Result 上行、就地短路（与 search handler 同构）。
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
import { type McpServerConfig, type McpServerStatus } from "@novel-master/core/model/mcp";
import { AppError } from "@novel-master/core/common";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import { FormatIpcError } from "../ipc-error.js";
import { IpcResults } from "../ipc-result.js";

/** OAuth 授权全程的等待上限：浏览器侧超过它视为放弃（loopback server 收口、invoke 以失败返回）。 */
const OAUTH_WAIT_TIMEOUT_MS = 5 * 60_000;

/** loopback 回调参数（URL query 的 code / state / error 原样透传给 core handleCallback）。 */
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
    async listServers(): Promise<IpcResult<readonly McpServerConfig[]>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            return IpcResults.from(await built.value.mcpConfig.list());
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async saveServer(req: McpSaveServerRequest): Promise<IpcResult<{ readonly serverId: string; readonly oauthMigrated?: boolean }>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            // saveServer 全编排（校验 / create·原地·换 ID 三分支 / bearer 时机 / 连接作废）住核心
            // 管理器（R13②），错误码 INFRA_VALIDATION_FAILED 与 detail 文案双端原样；已知失败沿
            // Result 上行经 IpcResults.from 转码，SKSP / KKV infra throw 由下方 catch 收口。
            return IpcResults.from(await built.value.mcpConfig.upsertServer(req));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async deleteServer(req: McpDeleteServerRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            // 删除的连接作废在服务 remove 成员内部完成（写成功刷镜像 + 作废连接），处理器不再手工补一刀。
            return IpcResults.from(await built.value.mcpConfig.remove(req.serverId));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    /** 连接一次并等结果（作废旧缓存；失败原因在 `failure.detail` 原文透出）。停用的服务器不联网，直接返回当前状态。保存后连、测试连接、列表菜单都调它。 */
    async connect(req: McpConnectRequest): Promise<IpcResult<McpServerStatus>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            return IpcResults.ok(await built.value.mcpConfig.connect(req.serverId));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    /** 进页面触发：对从未尝试 / 已断开的服务器后台发起一轮连接；等本轮尝试结束后返回（管理器永不 reject）。 */
    async connectUnconnected(): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            await built.value.mcpConfig.connectUnconnected();
            return IpcResults.ok(undefined);
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async listServerStatuses(): Promise<IpcResult<readonly McpServerStatus[]>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            return IpcResults.ok(built.value.mcpConfig.serverStatuses());
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    /**
     * 详情页「工具」卡的行清单：经 serverTools 原样读该 server 的缓存 + 禁用位，只读缓存不触发请求。
     * 不能用装配面的 cachedTools——它的出口滤掉了被关掉的工具，拿它当行清单，关掉的工具会从卡上消失、没法再打开。
     * 禁用位只读 `disabledToolsSync` 镜像（装配期 prime + 写成功必刷，R2），与行清单的来源分开。
     */
    async toolList(req: McpToolListRequest): Promise<IpcResult<readonly McpToolRowDto[]>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const cached = built.value.mcpConfig.serverTools(req.serverId);
            const disabledNames = built.value.mcpConfig.disabledToolsSync(req.serverId);
            return IpcResults.ok(cached.map((entry) => ({ toolName: entry.toolName, toolDescription: entry.toolDescription, disabled: disabledNames.includes(entry.toolName) })));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    /** 每工具启停：KKV 直写；过滤发生在 cachedTools 出口，被关的工具下一次装配自然不注册进 agent，无需重连。 */
    async setToolDisabled(req: McpSetToolDisabledRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            return IpcResults.from(await built.value.mcpConfig.setToolDisabled(req.serverId, req.toolName, req.disabled));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    /**
     * 发起 OAuth 授权：先起 loopback server 拿 redirectUrl，再调 `McpOAuth.start`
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
                const started = await rt.mcpOAuth.start(req.serverId, loopback.redirectUrl);
                if (!started.ok) return { ok: false, error: FormatIpcError.format(started.error) };
                // 浏览器由 main 侧打开（spec §八桌面口径）；openExternal 的 reject 走 catch
                // 立即收口，不让用户对着 5 分钟超时干等。
                await shell.openExternal(started.value.authorizeUrl);
                const callback = await Promise.race([loopback.waitCallback(), timeoutPromise]);
                const handled = await rt.mcpOAuth.handleCallback(req.serverId, callback);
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
        try {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            // 授权态一行读口（R13③）：oauth 鉴权 server 过滤与 SKSP 单键 JSON 的容错解析
            // （缺失 / 损坏按未授权）都住服务；这里只把行形状折回 IPC DTO（Record<string, boolean>）。
            const states = await built.value.mcpConfig.oauthStates();
            if (!states.ok) return { ok: false, error: FormatIpcError.format(states.error) };
            return IpcResults.ok(Object.fromEntries(states.value.map((state) => [state.serverId, state.authorized] as const)));
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },
} as const;
