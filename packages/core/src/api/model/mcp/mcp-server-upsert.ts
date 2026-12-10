/**
 * MCP 服务器保存编排的数据契约（service-rules §二 R13②）：桌面 saveServer
 * 处理器请求原样形状的输入与编排结果（`@novel-master/core/model/mcp`）。
 * 编排本体在 `internal/domain/manager/mcp/save-mcp-server.manager.ts`，
 * 应用经 `McpConfigService.upsertServer` 一行转调。
 *
 * @module api/model/mcp/mcp-server-upsert
 */

/** 双端 saveServer 表单原样形状（桌面 IPC `McpSaveServerRequest` 同形）。 */
export type McpSaveServerInput = {
    readonly id: string;
    readonly description: string;
    readonly enabled?: boolean;
    readonly transportType: string;
    /** http / sse 的端点 URL（stdio 不读）。 */
    readonly url?: string;
    readonly authType: string;
    /** 缺省 / 非正数钳到 MIN/DEFAULT（与两端现行为逐位一致）。 */
    readonly timeoutMs?: number;
    /** true = 新建（ID 撞名拒绝）；否则原地保存或按 previousId 换 ID。 */
    readonly create?: boolean;
    /** 换 ID 保存时的旧 ID（trim 后非空且 ≠ 新 id 才走换 ID 分支）。 */
    readonly previousId?: string;
    /** bearer 明文：undefined = 保留、空串 = 清除、非空 = 覆盖。 */
    readonly bearerToken?: string | null;
};

/** {@link McpConfigService.upsertServer} 的结果：serverId 为 trim 后生效 ID；换 ID 分支附 oauthMigrated（false = 旧 OAuth 会话键搬迁失败，需重新授权）。 */
export type McpUpsertOutcome = {
    readonly serverId: string;
    readonly oauthMigrated?: boolean;
};
