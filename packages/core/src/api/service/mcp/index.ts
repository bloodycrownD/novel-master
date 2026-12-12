/**
 * MCP 服务出口（`@novel-master/core/service/mcp`）：连接 / OAuth / 传输 /
 * 配置操作端口类型与配置操作服务（layer-exports-plan §3.2 mcp 行 svc +
 * H1 §4-60~62 段，service-rules §二 R13）。McpServerConfigOps / McpSecretRefs /
 * McpServerRename 已收回核心，应用经 DefaultMcpConfigService 实例转调
 * （超时常量同源、密文格式不变）；配置存储端口类型收进核心内部（G-E①），
 * 两端经登记表 `mcp` 行（`@novel-master/core/registry`）取实例。
 * 数据契约走 `@novel-master/core/model/mcp`。
 *
 * @module api/service/mcp
 */

export type { McpConnectionManager, McpOAuth } from "@/internal/domain/manager/mcp/mcp-runtime.manager.js";
export type { McpHttpRequest, McpHttpResponse, McpRequestFn } from "@/internal/infra/mcp/ports/mcp-transport.port.js";
export type { McpDisabledTools } from "@/internal/domain/manager/mcp/mcp-runtime.manager.js";
export type { McpServerConfigInput } from "@/api/model/mcp/mcp-server-config.js";
export type { McpConfigService, McpOAuthState, McpSecretRefKind } from "./port/mcp-config.port.js";
export { DefaultMcpConfigService } from "@/internal/domain/manager/mcp/mcp-config.manager.js";
