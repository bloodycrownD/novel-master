/**
 * MCP 工具定义与会话随行契约：网络层拉回来的一条工具定义、装配期摊平后的
 * 启用工具条目（服务器为读取 DTO），以及会带新会话编号返回的请求结果。
 *
 * @module api/model/mcp/mcp-tool-definition
 */

import type { McpServerDto } from "./mcp-server.dto.js";

/** 网络层拉回来的一条 MCP 工具定义。 */
export interface McpToolDefinition {
    /** MCP 侧原始工具名（未 slug；调用时原样传给 server）。 */
    readonly name: string;
    /** MCP 工具描述；缺省时装配面回落原始工具名。 */
    readonly description?: string;
    /** MCP server 在 tools/list 里声明的入参 JSON Schema；原样给模型看（校验仍交给 server）。 */
    readonly inputSchema?: Readonly<Record<string, unknown>>;
}

/** 装配期一条已启用的 MCP 工具：服务器读取 DTO + 注册名 + 原始工具定义。 */
export interface McpEnabledTool extends McpToolDefinition {
    /** 服务器读取 DTO（带已解析的 bearer 令牌与会话编号）。 */
    readonly server: McpServerDto;
    /** 注册进工具表的复合名（经 McpToolSlug 归一）。 */
    readonly toolName: string;
}

/** 单次请求的会话随行结果：服务器发了新会话编号就带回来，没发就是 null。 */
export interface Sessioned<T> {
    readonly value: T;
    readonly sessionId: string | null;
}
