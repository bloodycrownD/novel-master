/**
 * MCP 服务器模型：`mcp_server` 表的一行（DO）。
 *
 * DO 只存密钥引用（`authType` / `secretRef`），不带明文令牌与会话编号；管理器对外
 * 读出的 `McpServerDto` 在这一行的字段之上附带已解析的 bearer 令牌与会话编号。
 *
 * @module api/model/mcp/mcp-server
 */

import type { OAuthDiscoveryState, StoredOAuthClientInformation, StoredOAuthTokens } from "@modelcontextprotocol/client";
import type { McpTransportType } from "./mcp-server-constants.js";

/** 工具状态：没记录的按启用处理。 */
export type McpToolStatus = "enabled" | "disabled";

/** `tools_json` 里单个工具的落库形态：完整定义 + 用户启停状态。 */
export interface McpStoredTool {
    readonly description?: string;
    readonly inputSchema?: Readonly<Record<string, unknown>>;
    readonly status: McpToolStatus;
}

/** OAuth 授权状态：存在行的配置里。令牌会过期，不是长期凭证，所以不进密钥表；字段缺省即没有。 */
export interface McpServerOAuthState {
    readonly client?: StoredOAuthClientInformation;
    readonly tokens?: StoredOAuthTokens;
    readonly codeVerifier?: string;
    readonly state?: string;
    readonly redirectUrl?: string;
    readonly discovery?: OAuthDiscoveryState;
}

/** 一台服务器的配置项（存 `config_json`）：单次 HTTP 请求超时，以及 OAuth 鉴权服务器的授权状态。 */
export interface McpServerSettings {
    readonly timeoutMs: number;
    readonly oauth?: McpServerOAuthState;
}

/** 查询条件：字段都可省略，传了才作为 WHERE 条件。 */
export interface McpQueryParams {
    readonly ids?: readonly string[];
    readonly enabled?: boolean;
}

/** 改一行：id 指明改哪一行，其余列只有传了才改。 */
export interface McpChanges {
    readonly id: string;
    readonly description?: string;
    readonly enabled?: boolean;
    readonly transportType?: McpTransportType;
    readonly url?: string;
    /** 与 secretRef 一起写：改鉴权必须同时给新的密钥引用。 */
    readonly authType?: "none" | "bearer" | "oauth";
    /** 与 authType 一起写：null 表示清空密钥引用。 */
    readonly secretRef?: string | null;
    readonly settings?: McpServerSettings;
    readonly tools?: Readonly<Record<string, McpStoredTool>>;
    readonly updatedAtMs?: number;
}

/** 删除条件：id 或 ids，全空不发语句。 */
export interface McpDeleteParams {
    readonly id?: string;
    readonly ids?: readonly string[];
}

/** 换编号结果：oauthMigrated=false 表示旧 OAuth 会话键搬迁失败（授权态回落未授权，需重新授权）。 */
export interface McpRenameOutcome {
    readonly oauthMigrated: boolean;
}

/** 一台 MCP 服务器：传输只有 http，鉴权一种，密钥只存引用。 */
export class McpServer {
    readonly id: string;
    readonly description: string;
    readonly enabled: boolean;
    readonly transportType: McpTransportType;
    readonly url: string;
    readonly authType: "none" | "bearer" | "oauth";
    readonly secretRef: string | null;
    readonly settings: McpServerSettings;
    readonly tools: Readonly<Record<string, McpStoredTool>>;
    readonly createdAtMs: number;
    readonly updatedAtMs: number;

    /** 新建一行：id 由调用方给，工具表为空，创建与更新时间都取当前时间。 */
    constructor(id: string, description: string, enabled: boolean, transportType: McpTransportType, url: string, authType: "none" | "bearer" | "oauth", secretRef: string | null, settings: McpServerSettings);
    /** 已有的一行：库里的行，或由它改出来的行。 */
    constructor(id: string, description: string, enabled: boolean, transportType: McpTransportType, url: string, authType: "none" | "bearer" | "oauth", secretRef: string | null, settings: McpServerSettings, tools: Readonly<Record<string, McpStoredTool>>, createdAtMs: number, updatedAtMs: number);
    constructor(...args: [string, string, boolean, McpTransportType, string, "none" | "bearer" | "oauth", string | null, McpServerSettings, Readonly<Record<string, McpStoredTool>>, number, number] | [string, string, boolean, McpTransportType, string, "none" | "bearer" | "oauth", string | null, McpServerSettings]) {
        if (args.length === 8) {
            const now = Date.now();
            args = [args[0], args[1], args[2], args[3], args[4], args[5], args[6], args[7], {}, now, now];
        }
        [this.id, this.description, this.enabled, this.transportType, this.url, this.authType, this.secretRef, this.settings, this.tools, this.createdAtMs, this.updatedAtMs] = args;
    }
}
