/**
 * MCP 服务出口（`@novel-master/core/service/mcp`）：连接 / OAuth / 传输 /
 * 配置存储端口类型与配置操作服务（layer-exports-plan §3.2 mcp 行 svc +
 * H1 §4-60~62 段）。McpServerConfigOps / McpSecretRefs / McpServerRename
 * 已收回核心，应用经 DefaultMcpConfigService 转调（超时常量同源、密文格式
 * 不变）。数据契约走 `@novel-master/core/model/mcp`。
 *
 * @module api/service/mcp
 */

export type { McpConnectionManager, McpOAuth } from "@/internal/domain/repo/mcp/port/mcp-connection.port.js";
export type { McpHttpRequest, McpHttpResponse, McpRequestFn } from "@/internal/infra/mcp/ports/mcp-transport.port.js";
export type { McpDisabledTools } from "@/internal/domain/repo/mcp/port/mcp-config-store.port.js";
export type {
    McpConfigService,
    McpConfigStore,
    McpRenameOutcome,
    McpSecretRefKind,
    McpServerConfigInput,
} from "./port/mcp-config.port.js";
export { DefaultMcpConfigService } from "./impl/mcp-config.service.js";
