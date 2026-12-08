/**
 * MCP 配置存储装配出口（`@novel-master/core/factory` 经 mcp 段，
 * layer-exports-plan §3.2 mcp 行 fct 段）。端口与配置操作走
 * `@novel-master/core/service/mcp`。
 *
 * @module api/factory/mcp-config-store/mcp-config-store-factory
 */

export { McpConfigStoreFactory } from "@/internal/domain/repo/mcp/impl/mcp-config-store.repository.js";
