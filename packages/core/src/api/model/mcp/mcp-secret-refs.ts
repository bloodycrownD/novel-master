/**
 * MCP 密钥引用命名契约：`mcp/{serverId}/<kind>`。
 *
 * @module api/model/mcp/mcp-secret-refs
 */

/** 密钥 ref 命名契约（`mcp/{serverId}/<kind>`）：bearer 密钥 / 自定义 header 表 / OAuth 状态 / MCP 会话编号。 */
export const McpSecretRefs = {
    bearer: (serverId: string): string => `mcp/${serverId}/bearer`,
    headers: (serverId: string): string => `mcp/${serverId}/headers`,
    oauth: (serverId: string): string => `mcp/${serverId}/oauth`,
    session: (serverId: string): string => `mcp/${serverId}/session`,
} as const;
