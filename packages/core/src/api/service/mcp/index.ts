/**
 * MCP 服务出口（`@novel-master/core/service/mcp`）：`McpService` 端口与
 * `DefaultMcpService` 实现，连同传输类型与授权态契约。
 * 两端经登记表 `mcpService` 行取实例；数据契约走 `@novel-master/core/model/mcp`。
 *
 * @module api/service/mcp
 */

export type { McpService } from "./port/mcp.port.js";
export { DefaultMcpService } from "./impl/mcp.service.js";
export type { McpHttpRequest, McpHttpResponse } from "@/internal/infra/mcp/ports/mcp-transport.port.js";
export type { McpOAuthState, McpSecretRefKind } from "@/api/model/mcp/mcp-config.js";
export type { McpRenameOutcome } from "@/api/model/mcp/mcp-server.js";
export type { McpServerDto } from "@/api/model/mcp/mcp-server.dto.js";
export type { McpToolDefinition, McpEnabledTool, Sessioned } from "@/api/model/mcp/mcp-tool-definition.js";
