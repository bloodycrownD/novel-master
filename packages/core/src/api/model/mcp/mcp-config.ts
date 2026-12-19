/**
 * MCP 配置域的契约类型（api/model 归位）：secret 表里的名字 种类与 OAuth 授权态行。
 *
 * 管理器（internal/domain/manager/mcp/mcp.manager.ts）与 OAuth 管理器
 * 对这些类型的依赖按「类型落 model」住本文件，端口按需再导出。
 *
 * @module api/model/mcp/mcp-config
 */

/** secret 表里的名字 段（`mcp/{serverId}/<kind>`）。 */
export type McpSecretRefKind = "bearer" | "headers" | "oauth";

/** OAuth 授权态单条（`oauthStates` 的行：按 server 粒度读 secret 表里的单键 JSON 解析）。 */
export type McpOAuthState = {
    readonly serverId: string;
    readonly authorized: boolean;
};
