/**
 * MCP 出口：连接管理、服务器配置、工具快照、配置/凭据存储与 OAuth。
 *
 * @module api/mcp
 */

export type {McpConnectionManager, McpOAuth} from "../internal/domain/repo/mcp/port/mcp-connection.port.js";
export type {McpToolSnapshot, McpServerStatus} from "../internal/domain/model/mcp/mcp-tool-snapshot.js";
export type {McpServerConfig, McpTransportType, McpAuthType, McpAuthConfig, McpTransportConfig} from "../internal/domain/model/mcp/mcp-server-config.js";
export {McpServerConfigOps, MCP_DEFAULT_TIMEOUT_MS, MCP_MIN_TIMEOUT_MS} from "../internal/domain/model/mcp/mcp-server-config.js";
export {McpServerRename} from "../internal/domain/manager/mcp/rename-mcp-server.manager.js";
export {McpConnectionManagerFactory, type McpConnectionManagerDeps} from "../internal/domain/manager/mcp/create-mcp-connection-manager.manager.js";
export type {McpHttpRequest, McpHttpResponse, McpRequestFn} from "../internal/infra/mcp/ports/mcp-transport.port.js";
export {McpConfigStoreFactory} from "../internal/domain/repo/mcp/impl/mcp-config-store.repository.js";
export {McpSecretRefs, type McpConfigStore, type McpDisabledTools} from "../internal/domain/repo/mcp/port/mcp-config-store.port.js";
export {McpOAuthFactory} from "../internal/domain/repo/mcp/mcp-oauth-provider.js";
