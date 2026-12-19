/**
 * MCP 运行时（登记表 `mcpRuntime` 行）：装配连接管理器与 OAuth 两个接缝。
 * 请求函数按各 server 的 `settings.timeoutMs` 选建并缓存复用；两者读
 * `mcpManager` 持有的服务器镜像。构造器一次性顺序装配，纯装配、零外部副作用。
 *
 * @module domain/manager/mcp/mcp-runtime
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { McpServerStatus, McpToolSnapshot } from "@/api/model/mcp/mcp-tool-snapshot.js";
import { MCP_DEFAULT_TIMEOUT_MS } from "@/api/model/mcp/mcp-server-rules.js";
import { McpOAuthFactory } from "@/internal/domain/manager/mcp/mcp-oauth.manager.js";
import type { McpConnectionManager, McpOAuth } from "@/internal/domain/repository/mcp/port/mcp-connection.port.js";
import type { McpOAuthCallback } from "@/internal/infra/mcp/impl/mcp-oauth-provider.js";
import type { McpHttpRequest, McpHttpResponse, McpRequestFn } from "@/internal/infra/mcp/ports/mcp-transport.port.js";
import { McpConnectionManagerFactory } from "./create-mcp-connection-manager.manager.js";

export type { McpConnectionManager, McpOAuth } from "@/internal/domain/repository/mcp/port/mcp-connection.port.js";

export class McpRuntime {
    // 按各 server 的 timeoutMs 选建请求函数并缓存复用（超时归一后缓存键有限）。
    private readonly requestFnCache = new Map<number, McpRequestFn>();

    private get mcpManager() { return CoreContainer.get("mcpManager"); }
    private get requestFnFor() { return CoreContainer.get("requestFnFor"); }

    /** 连接管理器（读服务器镜像与工具状态）。 */
    readonly connectionManager: McpConnectionManager;
    /** OAuth 双端回调接缝。 */
    readonly oauth: McpOAuth;

    constructor() {
        const requestFn: McpRequestFn = (req: McpHttpRequest): Promise<McpHttpResponse> => {
            const timeoutMs = this.mcpManager.listServersSync().find((candidate) => candidate.url === req.url)?.settings.timeoutMs ?? MCP_DEFAULT_TIMEOUT_MS;
            const cached = this.requestFnCache.get(timeoutMs) ?? this.requestFnFor(timeoutMs);
            this.requestFnCache.set(timeoutMs, cached);
            return cached(req);
        };
        this.connectionManager = McpConnectionManagerFactory.create({ listServers: () => this.mcpManager.listServersSync(), requestFn });
        this.oauth = McpOAuthFactory.create({ listServers: () => this.mcpManager.listServersSync() });
    }

    /** 显式连接一台服务器并等结果。 */
    connect(serverId: string): Promise<McpServerStatus> {
        return this.connectionManager.connect(serverId);
    }

    /** 进页面触发：对 pending / disconnected 服务器后台发起一轮连接。 */
    connectUnconnected(): Promise<void> {
        return this.connectionManager.connectUnconnected();
    }

    /** 全部服务器当前连接状态快照。 */
    serverStatuses(): readonly McpServerStatus[] {
        return this.connectionManager.serverStatuses();
    }

    /** 详情页工具卡行清单：原样读该 server 缓存全部工具。 */
    serverTools(serverId: string): readonly McpToolSnapshot[] {
        return this.connectionManager.serverTools(serverId);
    }

    /** 退出清场：关闭全部活动连接。 */
    closeAll(): Promise<void> {
        return this.connectionManager.closeAll();
    }

    /** 发起 OAuth 授权。 */
    startOAuth(serverId: string, redirectUrl: string): Promise<Result<{ readonly authorizeUrl: string }, AppError>> {
        return this.oauth.start(serverId, redirectUrl);
    }

    /** 接住 OAuth 回调完成 code 换 token。 */
    handleOAuthCallback(serverId: string, callback: McpOAuthCallback): Promise<Result<void, AppError>> {
        return this.oauth.handleCallback(serverId, callback);
    }
}
