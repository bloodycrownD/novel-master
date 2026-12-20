/**
 * MCP 服务实现（登记行 `mcpService`）：逐方法转调 `mcpManager`、`mcpFetchManager`；
 * OAuth 发起与回调把服务器包成宿主后交通用 `oauthManager`。
 *
 * @module service/mcp/impl/mcp.service
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { Result } from "@/api/common/errors/result.js";
import type { McpOAuthState } from "@/api/model/mcp/mcp-config.js";
import type { OAuthCallback } from "@/api/model/oauth/oauth-state.js";
import type { McpChanges, McpQueryParams, McpRenameOutcome, McpServer, McpToolStatus } from "@/api/model/mcp/mcp-server.js";
import type { McpServerDto } from "@/api/model/mcp/mcp-server.dto.js";
import type { McpEnabledTool, McpToolDefinition } from "@/api/model/mcp/mcp-tool-definition.js";
import type { McpService } from "../port/mcp.port.js";

export class DefaultMcpService implements McpService {
    private get mcpManager() { return CoreContainer.get("mcpManager"); }
    private get mcpFetchManager() { return CoreContainer.get("mcpFetchManager"); }
    private get oauthManager() { return CoreContainer.get("oauthManager"); }

    queryByParams(params: McpQueryParams): Promise<Result<readonly McpServerDto[], AppError>> {
        return this.mcpManager.queryByParams(params);
    }

    queryById(id: string): Promise<Result<McpServerDto | null, AppError>> {
        return this.mcpManager.queryById(id);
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

    listEnabledTools(): Promise<Result<readonly McpEnabledTool[], AppError>> {
        return this.mcpManager.listEnabledTools();
    }

    replaceTools(serverId: string, definitions: readonly McpToolDefinition[]): Promise<Result<void, AppError>> {
        return this.mcpManager.replaceTools(serverId, definitions);
    }

    refreshTools(serverId: string): Promise<InFlightRequest<readonly McpToolDefinition[]>> {
        return this.mcpFetchManager.fetchToolsByServerId(serverId);
    }

    async startOAuth(serverId: string, redirectUrl: string): Promise<Result<{ readonly authorizeUrl: string }, AppError>> {
        const host = await this.mcpManager.oauthHost(serverId);
        return host.ok ? this.oauthManager.start(host.value, redirectUrl) : Result.err(host.error);
    }

    async handleOAuthCallback(serverId: string, callback: OAuthCallback): Promise<Result<void, AppError>> {
        const host = await this.mcpManager.oauthHost(serverId);
        return host.ok ? this.oauthManager.handleCallback(host.value, callback) : Result.err(host.error);
    }
}
