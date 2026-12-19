/**
 * MCP 域数据契约出口（`@novel-master/core/model/mcp`）：服务器行模型、规则常量、
 * 密钥引用契约、工具快照与 OAuth 授权态。端口与操作走 `@novel-master/core/service/mcp`；
 * 登记表行走 `@novel-master/core/registry`。
 *
 * @module api/model/mcp
 */

export type { McpToolSnapshot, McpServerStatus } from "./mcp-tool-snapshot.js";
export { McpServer } from "./mcp-server.js";
export type { McpToolStatus, McpServerSettings, McpQueryParams, McpChanges, McpDeleteParams, McpRenameOutcome } from "./mcp-server.js";
export { MCP_DEFAULT_TIMEOUT_MS, MCP_MIN_TIMEOUT_MS, McpServerRules } from "./mcp-server-rules.js";
export type { McpTransportType, McpAuthType } from "./mcp-server-rules.js";
export { McpSecretRefs } from "./mcp-secret-refs.js";
export type { McpOAuthState, McpSecretRefKind } from "./mcp-config.js";
