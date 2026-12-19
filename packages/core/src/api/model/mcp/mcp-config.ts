/**
 * MCP 配置域的契约类型（api/model 归位）：secret 表里的名字 种类与 OAuth 授权态行。
 *
 * 原声明住 api/service/mcp/port/mcp-config.port.ts；配置服务实现随
 * mcp 行归位管理器（internal/domain/manager/mcp/mcp-config.manager.ts，
 * 服务层边界守卫②：登记表装配边随归位消失）后，管理器对这些类型的
 * 依赖按「类型落 model」改道本文件，端口照旧再导出保持应用消费面不变。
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
