/**
 * MCP 域出口（spec service-composition §2.1）：只 re-export 域端口类型，
 * 不转出任何实现值（裁决 7）。消费方引类型走这里；取服务一律
 * `Services.get('mcp')`（@/lib/service/registry）。
 */
export type {McpService, McpServiceDeps} from './port/mcp.port';
export type {McpConnectionHandle, McpRuntimeHandle, BearerSecretHandle} from './port/mcp.port';
