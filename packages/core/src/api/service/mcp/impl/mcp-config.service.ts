/**
 * MCP 配置操作服务（`@novel-master/core/service/mcp`）：impl 逐字转调
 * model/repo/manager 本体（layer-exports-plan §4-60~62）——配置规则不进
 * 出口面，服务承载协议边界。
 *
 * @module service/mcp/impl/mcp-config.service
 */

import { MCP_DEFAULT_TIMEOUT_MS, MCP_MIN_TIMEOUT_MS, McpServerConfigOps } from "@/internal/domain/model/mcp/mcp-server-config.js";
import { McpSecretRefs } from "@/internal/domain/repo/mcp/port/mcp-config-store.port.js";
import { McpServerRename } from "@/internal/domain/manager/mcp/rename-mcp-server.manager.js";
import type { McpTransportConfig, McpAuthConfig } from "@/internal/domain/model/mcp/mcp-server-config.js";
import type { McpConfigService, McpSecretRefKind, McpServerConfigInput } from "../port/mcp-config.port.js";

export const DefaultMcpConfigService: McpConfigService = {
    normalizeServerConfig: (input: McpServerConfigInput) => {
        let transport: McpTransportConfig;
        if (input.transportType === "stdio") {
            transport = { type: "stdio" };
        } else if (input.transportType === "sse") {
            transport = { type: "sse", url: input.url ?? "" };
        } else {
            transport = { type: "http", url: input.url ?? "" };
        }
        let auth: McpAuthConfig;
        if (input.authType === "oauth") {
            auth = { type: "oauth" };
        } else if (input.authType === "bearer") {
            auth = { type: "bearer", secretRef: McpSecretRefs.bearer(input.id) };
        } else {
            auth = { type: "none" };
        }
        return {
            id: input.id,
            description: input.description,
            enabled: input.enabled !== false,
            transport,
            timeoutMs: input.timeoutMs != null && Number.isFinite(input.timeoutMs) && input.timeoutMs > 0 ? Math.max(MCP_MIN_TIMEOUT_MS, Math.trunc(input.timeoutMs)) : MCP_DEFAULT_TIMEOUT_MS,
            auth,
        };
    },

    isValidId: (id) => McpServerConfigOps.isValidId(id),

    buildSecretRef: (kind: McpSecretRefKind, serverId: string) => {
        if (kind === "bearer") return McpSecretRefs.bearer(serverId);
        if (kind === "headers") return McpSecretRefs.headers(serverId);
        return McpSecretRefs.oauth(serverId);
    },

    renameServer: (deps, oldId, config, afterRename) => McpServerRename.withAfterStep(deps, oldId, config, afterRename),
};
