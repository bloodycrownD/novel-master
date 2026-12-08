/**
 * MCP OAuth 提供方装配出口（`@novel-master/core/factory` 经 mcp 段，
 * layer-exports-plan §3.2 mcp 行 fct 段）。端口与配置操作走
 * `@novel-master/core/service/mcp`。
 *
 * @module api/factory/mcp-oauth/mcp-oauth-factory
 */

export { McpOAuthFactory } from "@/internal/domain/repo/mcp/mcp-oauth-provider.js";
