/**
 * MCP 服务器读取 DTO：服务器行（DO）的全部字段 + 已解析的 bearer 令牌与会话编号。
 *
 * 一行（DO）只存密钥引用，`authToken` 仅 bearer 鉴权且带 `secretRef` 的行有值，
 * 其余为 null；`sessionId` 是该服务器落库的 MCP 会话编号，没有为 null。密钥读取
 * 失败按没有令牌 / 没有会话处理。
 *
 * @module api/model/mcp/mcp-server.dto
 */

import type { McpTransportType } from "./mcp-server-constants.js";
import { McpServer, type McpServerSettings, type McpStoredTool } from "./mcp-server.js";

/** 一台 MCP 服务器的读取 DTO：DO 全部字段 + 已解析的 bearer 令牌与会话编号。 */
export class McpServerDto {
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
    /** 已解析的 bearer 令牌；非 bearer 鉴权、无密钥引用或读取失败时为 null。 */
    readonly authToken: string | null;
    /** 已落库的 MCP 会话编号；没有或读取失败时为 null。 */
    readonly sessionId: string | null;

    /** 由一行（DO）加上解析好的令牌与会话编号组装。 */
    constructor(server: McpServer, authToken: string | null, sessionId: string | null) {
        this.id = server.id;
        this.description = server.description;
        this.enabled = server.enabled;
        this.transportType = server.transportType;
        this.url = server.url;
        this.authType = server.authType;
        this.secretRef = server.secretRef;
        this.settings = server.settings;
        this.tools = server.tools;
        this.createdAtMs = server.createdAtMs;
        this.updatedAtMs = server.updatedAtMs;
        this.authToken = authToken;
        this.sessionId = sessionId;
    }
}
