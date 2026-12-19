/**
 * MCP 服务端口（`@novel-master/core/service/mcp`）：两端唯一入口。方法 = 管理器
 * 的公开方法（行 CRUD / 工具状态 / 换编号 / 镜像 / 密钥与 OAuth 状态）+ 运行时面
 * （连接 / 状态 / 工具清单 / 关闭 / OAuth 发起与回调）。实现 `DefaultMcpService`
 * 只做转手。
 *
 * @module service/mcp/port/mcp
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { McpOAuthState } from "@/api/model/mcp/mcp-config.js";
import type { McpChanges, McpQueryParams, McpRenameOutcome, McpServer, McpToolStatus } from "@/api/model/mcp/mcp-server.js";
import type { McpServerStatus, McpToolSnapshot } from "@/api/model/mcp/mcp-tool-snapshot.js";
import type { McpOAuthCallback } from "@/internal/infra/mcp/impl/mcp-oauth-provider.js";

/** MCP 服务：服务器配置操作、镜像读写、密钥 / 授权面与连接面。 */
export interface McpService {
    /** 按条件读服务器行（读库）。 */
    queryByParams(params: McpQueryParams): Promise<Result<readonly McpServer[], AppError>>;
    /** 按条件点查一行；没有返回 null。 */
    queryById(params: McpQueryParams): Promise<Result<McpServer | null, AppError>>;
    /** 新建一行（不碰 bearer 密钥，写密钥走 setBearerKey）。 */
    insert(server: McpServer): Promise<Result<void, AppError>>;
    /** 改一行（只改传了值的列，不碰 bearer 密钥）；返回改到的行数。 */
    updateByParams(changes: McpChanges): Promise<Result<number, AppError>>;
    /** 删一台服务器（连带清 bearer / headers / oauth 密钥）；写成功刷镜像并作废连接缓存。 */
    deleteById(serverId: string): Promise<Result<void, AppError>>;
    /** 改某工具状态（`enabled` / `disabled`）；写成功刷镜像。 */
    updateToolStatus(serverId: string, toolName: string, status: McpToolStatus): Promise<Result<void, AppError>>;
    /** 换编号：改主键行 + 迁移三类密钥引用 + 清旧引用，同一事务失败整体回滚。 */
    renameById(oldId: string, server: McpServer): Promise<Result<McpRenameOutcome, AppError>>;
    /** 装配期首读镜像（失败按空镜像继续，不阻断启动）。 */
    prime(): Promise<void>;
    /** 手动重读镜像。 */
    reload(): Promise<Result<readonly McpServer[], AppError>>;
    /** 同步读服务器镜像（列表页 / 详情页 / OAuth 共用）。 */
    listServersSync(): readonly McpServer[];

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

    /** 显式连接一台服务器并等结果（停用的服务器不联网直接回当前状态）。 */
    connect(serverId: string): Promise<McpServerStatus>;
    /** 进页面触发：对 pending / disconnected 服务器后台发起一轮连接，本轮结束返回（永不 reject）。 */
    connectUnconnected(): Promise<void>;
    /** 全部服务器当前连接状态快照。 */
    serverStatuses(): readonly McpServerStatus[];
    /** 详情页工具卡行清单：原样读该 server 缓存全部工具（不过滤开关、不看状态）。 */
    serverTools(serverId: string): readonly McpToolSnapshot[];
    /** 退出清场：关闭全部活动连接。 */
    closeAll(): Promise<void>;
    /** 发起 OAuth 授权（返回 authorizeUrl 由调用方开浏览器）。 */
    startOAuth(serverId: string, redirectUrl: string): Promise<Result<{ readonly authorizeUrl: string }, AppError>>;
    /** 接住 OAuth 回调完成 code 换 token。 */
    handleOAuthCallback(serverId: string, callback: McpOAuthCallback): Promise<Result<void, AppError>>;
}
