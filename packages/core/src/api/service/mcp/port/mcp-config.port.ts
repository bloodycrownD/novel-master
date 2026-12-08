/**
 * MCP 配置操作端口（`@novel-master/core/service/mcp`）：配置归一、ID 校验、
 * SKSP ref 构造与换 ID 编排的应用消费面（layer-exports-plan §4-60~62）。
 * 归一/校验/ref 构造逐字转调 model / repo 零件，renameServer 逐字转调
 * manager 编排——超时常量同源（MCP_MIN/DEFAULT_TIMEOUT_MS），密文格式
 * （`mcp/{serverId}/{bearer|headers|oauth}`）不变。
 *
 * @module service/mcp/port/mcp-config
 */

import type { Result } from "@/internal/errors/either.js";
import type { AppError } from "@/internal/errors/app-error.js";
import type { McpServerConfig } from "@/internal/domain/model/mcp/mcp-server-config.js";
import type { McpConfigStore, McpRenameOutcome } from "@/internal/domain/repo/mcp/port/mcp-config-store.port.js";

export type { McpConfigStore, McpRenameOutcome };

/** SKSP ref 段（`mcp/{serverId}/<kind>`）。 */
export type McpSecretRefKind = "bearer" | "headers" | "oauth";

/** 双端表单的配置归一输入：transport/authType 按 string 判定（非三值的落位与两端现行为一致）。 */
export type McpServerConfigInput = {
    readonly id: string;
    readonly description: string;
    readonly enabled?: boolean;
    readonly transportType: string;
    /** http / sse 的端点 URL（stdio 不读）。 */
    readonly url?: string;
    readonly authType: string;
    /** 缺省 / 非正数钳到 MIN/DEFAULT（与两端现行为逐位一致）。 */
    readonly timeoutMs?: number;
};

/** MCP 配置操作服务（与零件/编排本体同签名）。 */
export type McpConfigService = {
    /** 表单值 → 归一 {@link McpServerConfig}（transport 联合 / auth 联合 / timeout 钳制）。 */
    normalizeServerConfig(input: McpServerConfigInput): McpServerConfig;
    /** ID 规则（`mcp__<ID>__<tool>` 的服务器段；表单判定先剥边缘空白由调用方完成）。 */
    isValidId(id: string): boolean;
    /** SKSP ref 构造（密文格式不变）。 */
    buildSecretRef(kind: McpSecretRefKind, serverId: string): string;
    /** 换 ID 编排：rename → afterRename，收尾失败按旧配置改回旧 ID。 */
    renameServer(deps: { readonly configStore: McpConfigStore }, oldId: string, config: McpServerConfig, afterRename?: () => Promise<void>): Promise<Result<McpRenameOutcome, AppError>>;
};
