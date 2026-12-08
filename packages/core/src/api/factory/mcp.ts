/**
 * MCP 装配出口（`@novel-master/core/factory` 经 mcp 段）：连接管理 / 配置
 * 存储 / OAuth 三个工厂（layer-exports-plan §3.2 mcp 行 fct 段，名字与层
 * 天然吻合）。端口与配置操作走 `@novel-master/core/service/mcp`。
 *
 * @module api/factory/mcp
 */

export { McpConnectionManagerFactory } from "@/internal/domain/manager/mcp/create-mcp-connection-manager.manager.js";
export { McpConfigStoreFactory } from "@/internal/domain/repo/mcp/impl/mcp-config-store.repository.js";
export { McpOAuthFactory } from "@/internal/domain/repo/mcp/mcp-oauth-provider.js";
