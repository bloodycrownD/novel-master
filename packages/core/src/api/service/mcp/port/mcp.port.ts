/**
 * MCP 服务端口（`@novel-master/core/service/mcp`）：两端唯一入口。方法 = 管理器
 * 的公开方法（行 CRUD / 工具状态 / 换编号 / 密钥与 OAuth 状态 / 启用工具读取与
 * 落库 / 工具拉取）+ OAuth 发起与回调。实现 `DefaultMcpService` 只做转手。
 *
 * @module service/mcp/port/mcp
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { McpOAuthCallback, McpOAuthState } from "@/api/model/mcp/mcp-config.js";
import type { McpChanges, McpQueryParams, McpRenameOutcome, McpServer, McpToolStatus } from "@/api/model/mcp/mcp-server.js";
import type { McpServerDto } from "@/api/model/mcp/mcp-server.dto.js";
import type { McpEnabledTool, McpToolDefinition } from "@/api/model/mcp/mcp-tool-definition.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";

/** MCP 服务：服务器配置操作、密钥 / 授权面与工具面。 */
export interface McpService {
    /** 按条件读服务器行并组装成 DTO（带已解析的 bearer 令牌与会话编号）。 */
    queryByParams(params: McpQueryParams): Promise<Result<readonly McpServerDto[], AppError>>;
    /** 按编号点查一行 DTO；没有返回 null。 */
    queryById(id: string): Promise<Result<McpServerDto | null, AppError>>;
    /** 新建一行（不碰 bearer 密钥，写密钥走 setBearerKey）。 */
    insert(server: McpServer): Promise<Result<void, AppError>>;
    /** 改一行（只改传了值的列，不碰 bearer 密钥）；返回改到的行数。 */
    updateByParams(changes: McpChanges): Promise<Result<number, AppError>>;
    /** 删一台服务器（连带清 bearer / headers / oauth / session 密钥）。 */
    deleteById(serverId: string): Promise<Result<void, AppError>>;
    /** 改某工具状态（`enabled` / `disabled`）。 */
    updateToolStatus(serverId: string, toolName: string, status: McpToolStatus): Promise<Result<void, AppError>>;
    /** 换编号：改主键行 + 迁移四类密钥引用 + 清旧引用，同一事务失败整体回滚。 */
    renameById(oldId: string, server: McpServer): Promise<Result<McpRenameOutcome, AppError>>;

    /** 写 bearer 明文（覆盖已有值）。 */
    setBearerKey(serverId: string, key: string): Promise<Result<void, AppError>>;
    /** 删 bearer 明文（引用不存在也视为成功）。 */
    clearBearerKey(serverId: string): Promise<Result<void, AppError>>;
    /** 是否已存 bearer 明文。 */
    hasBearerKey(serverId: string): Promise<Result<boolean, AppError>>;
    /** 全部 oauth 鉴权 server 的授权态。 */
    oauthStates(): Promise<Result<readonly McpOAuthState[], AppError>>;
    /** 单 server 授权态判定（缺失 / 损坏 JSON 按未授权）。 */
    authorized(serverId: string): Promise<Result<boolean, AppError>>;

    /** 装配读取面：启用服务器里未关闭且注册名不冲突的工具条目。 */
    listEnabledTools(): Promise<Result<readonly McpEnabledTool[], AppError>>;
    /** 把拉回来的工具清单覆盖落库（同名保留原启停状态，清单外旧工具丢弃）。 */
    replaceTools(serverId: string, definitions: readonly McpToolDefinition[]): Promise<Result<void, AppError>>;
    /** 按服务器编号拉取工具清单并落库；同一服务器在途时共享同一个在途请求。 */
    refreshTools(serverId: string): Promise<InFlightRequest<readonly McpToolDefinition[]>>;
    /** 发起 OAuth 授权（返回 authorizeUrl 由调用方开浏览器）。 */
    startOAuth(serverId: string, redirectUrl: string): Promise<Result<{ readonly authorizeUrl: string }, AppError>>;
    /** 接住 OAuth 回调完成 code 换 token。 */
    handleOAuthCallback(serverId: string, callback: McpOAuthCallback): Promise<Result<void, AppError>>;
}
