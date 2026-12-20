/**
 * MCP 域数据契约出口（`@novel-master/core/model/mcp`）：服务器行模型、类型与常量、
 * 密钥引用契约、工具定义与会话随行契约及 OAuth 授权态。端口与操作走
 * `@novel-master/core/service/mcp`；登记表行走 `@novel-master/core/registry`。
 *
 * @module api/model/mcp
 */

export { McpServer } from "./mcp-server.js";
export type { McpServerDto } from "./mcp-server.dto.js";
export type { McpToolStatus, McpStoredTool, McpServerSettings, McpQueryParams, McpChanges, McpDeleteParams, McpRenameOutcome } from "./mcp-server.js";
export type { McpToolDefinition, McpEnabledTool, Sessioned } from "./mcp-tool-definition.js";
export { MCP_DEFAULT_TIMEOUT_MS, MCP_ID_PATTERN, MCP_MIN_TIMEOUT_MS } from "./mcp-server-constants.js";
export type { McpTransportType, McpAuthType } from "./mcp-server-constants.js";
export { McpSecretRefs } from "./mcp-secret-refs.js";
export type { McpOAuthCallback, McpOAuthState, McpSecretRefKind } from "./mcp-config.js";
