/**
 * MCP 运行时（登记表 `mcp` 行）：装配配置服务、连接管理器与 OAuth 三个接缝。
 * 请求函数按各 server 的 timeoutMs 选建并缓存复用；连接管理器和 OAuth 读配置
 * 服务持有的同一份服务器镜像。构造器一次性顺序装配，纯装配、零外部副作用。
 *
 * @module domain/manager/mcp/mcp-runtime
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import { MCP_DEFAULT_TIMEOUT_MS } from "@/api/model/mcp/mcp-server-config.js";
import { McpOAuthFactory } from "@/internal/domain/manager/mcp/mcp-oauth.manager.js";
import type { McpConnectionManager, McpOAuth } from "@/internal/domain/repository/mcp/port/mcp-connection.port.js";
import { McpSecretRefs } from "@/internal/domain/repository/mcp/port/mcp-config-store.port.js";
import type { McpConfigStore, McpDisabledTools, McpRenameOutcome } from "@/internal/domain/repository/mcp/port/mcp-config-store.port.js";
import type { McpHttpRequest, McpHttpResponse, McpRequestFn } from "@/internal/infra/mcp/ports/mcp-transport.port.js";
import type { McpRuntimeSeams } from "@/api/model/mcp/mcp-runtime.js";
import { McpConnectionManagerFactory } from "./create-mcp-connection-manager.manager.js";

// 存储契约类型经 mcp 行宿主转出，服务层不直取仓储端口。
export { McpSecretRefs };
export type { McpConnectionManager, McpOAuth, McpConfigStore, McpDisabledTools, McpRenameOutcome };

export class McpRuntime implements McpRuntimeSeams {
    // 按各 server 的 timeoutMs 选建请求函数并缓存复用（超时归一后缓存键有限）。
    private readonly requestFnCache = new Map<number, McpRequestFn>();

    /** 配置操作服务（CRUD、保存编排、密钥 / 授权面与镜像读口）。 */
    readonly configService: McpRuntimeSeams["configService"];
    /** 连接管理器（读 servers 与禁用表镜像）。 */
    readonly connectionManager: McpConnectionManager;
    /** OAuth 双端回调接缝。 */
    readonly oauth: McpOAuth;

    constructor() {
        this.configService = CoreContainer.get("mcpConfigService");
        const requestFn: McpRequestFn = (req: McpHttpRequest): Promise<McpHttpResponse> => {
            const timeoutMs = this.configService.listServersSync().find((candidate) => candidate.transport.type !== "stdio" && candidate.transport.url === req.url)?.timeoutMs ?? MCP_DEFAULT_TIMEOUT_MS;
            const cached = this.requestFnCache.get(timeoutMs) ?? CoreContainer.get("requestFnFor")(timeoutMs);
            this.requestFnCache.set(timeoutMs, cached);
            return cached(req);
        };
        // 连接管理器在配置服务之后装配：读同一份镜像，作废回调在调用时才取它。
        this.connectionManager = McpConnectionManagerFactory.create({
            listServers: () => this.configService.listServersSync(),
            requestFn,
            disabledTools: this.configService.disabledToolsSync.bind(this.configService),
        });
        this.oauth = McpOAuthFactory.create({ listServers: () => this.configService.listServersSync() });
    }
}
