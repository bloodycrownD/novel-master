/**
 * MCP 配置域的契约类型（api/model 归位）：secret 表里的名字 种类与 OAuth 授权态行。
 *
 * 管理器（internal/domain/manager/mcp/mcp.manager.ts）与 OAuth 管理器
 * 对这些类型的依赖按「类型落 model」住本文件，端口按需再导出。
 *
 * @module api/model/mcp/mcp-config
 */

/** secret 表里的名字 段（`mcp/{serverId}/<kind>`）。 */
// nm-style: keep-tmp-rule — MCP 配置域契约类型聚合文件（secret ref 种类 / OAuth 授权态 / 回调载荷），按域命名不按导出名拆分。
export type McpSecretRefKind = "bearer" | "headers" | "oauth" | "session";

/** OAuth 授权态单条（`oauthStates` 的行：按 server 粒度读 secret 表里的单键 JSON 解析）。 */
export type McpOAuthState = {
    readonly serverId: string;
    readonly authorized: boolean;
};

/** OAuth 回调的原始载荷（桌面 loopback handler 与移动 deep link service 原样透传的查询参数）。 */
export type McpOAuthCallback = {
    readonly code?: string;
    readonly state?: string;
    readonly error?: string;
};
