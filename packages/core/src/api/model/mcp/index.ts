/**
 * MCP 域数据契约出口（`@novel-master/core/model/mcp`）：服务器配置、传输 /
 * 鉴权形态、工具快照与超时常量（layer-exports-plan §3.2 mcp 行 mdl 段）。
 * 端口与配置操作走 `@novel-master/core/service/mcp`；三个工厂走
 * `@novel-master/core/registry`。
 *
 * @module api/model/mcp
 */

export type { McpToolSnapshot, McpServerStatus } from "./mcp-tool-snapshot.js";
export { McpServer } from "./mcp-server.js";
export type { McpToolStatus, McpServerSettings, McpQueryParams, McpChanges, McpDeleteParams } from "./mcp-server.js";
export type { McpServerConfig, McpTransportType, McpAuthType, McpAuthConfig, McpTransportConfig, McpServerConfigInput } from "./mcp-server-config.js";
export { MCP_DEFAULT_TIMEOUT_MS, MCP_MIN_TIMEOUT_MS } from "./mcp-server-config.js";
export type { McpSaveServerInput, McpUpsertOutcome } from "./mcp-server-upsert.js";
// 运行时装配契约（原 createMcpRuntime 的依赖与接缝面；登记表 mcp 行用此形）。
export type { McpRuntimeDeps, McpRuntimeSeams } from "./mcp-runtime.js";
