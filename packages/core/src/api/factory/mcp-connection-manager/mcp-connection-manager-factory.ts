/**
 * MCP 连接管理装配出口（`@novel-master/core/factory` 经 mcp 段，
 * layer-exports-plan §3.2 mcp 行 fct 段）。端口与配置操作走
 * `@novel-master/core/service/mcp`。
 *
 * @module api/factory/mcp-connection-manager/mcp-connection-manager-factory
 */

export { McpConnectionManagerFactory } from "@/internal/domain/manager/mcp/create-mcp-connection-manager.manager.js";
