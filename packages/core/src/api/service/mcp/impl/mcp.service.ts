/**
 * MCP 服务实现（登记行 `mcpService`）：逐方法转调 `mcpManager` 与 `mcpRuntime`，
 * 不持有状态、不做编排。
 *
 * @module service/mcp/impl/mcp.service
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { McpOAuthState } from "@/api/model/mcp/mcp-config.js";
import type { McpChanges, McpQueryParams, McpRenameOutcome, McpServer, McpToolStatus } from "@/api/model/mcp/mcp-server.js";
import type { McpServerStatus, McpToolSnapshot } from "@/api/model/mcp/mcp-tool-snapshot.js";
import type { McpOAuthCallback } from "@/internal/infra/mcp/impl/mcp-oauth-provider.js";
import type { McpService } from "../port/mcp.port.js";

export class DefaultMcpService implements McpService {
    private get mcpManager() { return CoreContainer.get("mcpManager"); }
    private get mcpRuntime() { return CoreContainer.get("mcpRuntime"); }

    queryByParams(params: McpQueryParams): Promise<Result<readonly McpServer[], AppError>> {
        return this.mcpManager.queryByParams(params);
    }

    queryById(params: McpQueryParams): Promise<Result<McpServer | null, AppError>> {
        return this.mcpManager.queryById(params);
    }

    insert(server: McpServer): Promise<Result<void, AppError>> {
        return this.mcpManager.insert(server);
    }

    updateByParams(changes: McpChanges): Promise<Result<number, AppError>> {
        return this.mcpManager.updateByParams(changes);
    }

    async deleteById(serverId: string): Promise<Result<void, AppError>> {
        const deleted = await this.mcpManager.deleteByParams({ id: serverId });
        return deleted.ok ? Result.ok(undefined) : Result.err(deleted.error);
    }

    updateToolStatus(serverId: string, toolName: string, status: McpToolStatus): Promise<Result<void, AppError>> {
        return this.mcpManager.updateToolStatus(serverId, toolName, status);
    }

    renameById(oldId: string, server: McpServer): Promise<Result<McpRenameOutcome, AppError>> {
        return this.mcpManager.renameById(oldId, server);
    }

    prime(): Promise<void> {
        return this.mcpManager.prime();
    }

    reload(): Promise<Result<readonly McpServer[], AppError>> {
        return this.mcpManager.reload();
    }

    listServersSync(): readonly McpServer[] {
        return this.mcpManager.listServersSync();
    }

    setBearerKey(serverId: string, key: string): Promise<Result<void, AppError>> {
        return this.mcpManager.setBearerKey(serverId, key);
    }

    clearBearerKey(serverId: string): Promise<Result<void, AppError>> {
        return this.mcpManager.clearBearerKey(serverId);
    }

    hasBearerKey(serverId: string): Promise<Result<boolean, AppError>> {
        return this.mcpManager.hasBearerKey(serverId);
    }

    oauthStates(): Promise<Result<readonly McpOAuthState[], AppError>> {
        return this.mcpManager.oauthStates();
    }

    authorized(serverId: string): Promise<Result<boolean, AppError>> {
        return this.mcpManager.authorized(serverId);
    }

    connect(serverId: string): Promise<McpServerStatus> {
        return this.mcpRuntime.connect(serverId);
    }

    connectUnconnected(): Promise<void> {
        return this.mcpRuntime.connectUnconnected();
    }

    serverStatuses(): readonly McpServerStatus[] {
        return this.mcpRuntime.serverStatuses();
    }

    serverTools(serverId: string): readonly McpToolSnapshot[] {
        return this.mcpRuntime.serverTools(serverId);
    }

    closeAll(): Promise<void> {
        return this.mcpRuntime.closeAll();
    }

    startOAuth(serverId: string, redirectUrl: string): Promise<Result<{ readonly authorizeUrl: string }, AppError>> {
        return this.mcpRuntime.startOAuth(serverId, redirectUrl);
    }

    handleOAuthCallback(serverId: string, callback: McpOAuthCallback): Promise<Result<void, AppError>> {
        return this.mcpRuntime.handleOAuthCallback(serverId, callback);
    }
}
