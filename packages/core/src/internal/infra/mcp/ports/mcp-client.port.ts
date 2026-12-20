/**
 * MCP 客户端端口：拉工具清单与调工具。调用方给会话编号与取消信号，没有编号时客户端自己握手；
 * 成功 / 取消 / 失败统一走 Outcome，失败只交还带原始响应的传输错误，归类由上层做。
 *
 * @module infra/mcp/ports/mcp-client.port
 */

import type { Outcome } from "@/api/common/errors/outcome.js";
import type { McpServer } from "@/api/model/mcp/mcp-server.js";
import type { McpToolDefinition, Sessioned } from "@/api/model/mcp/mcp-tool-definition.js";

/** MCP 协议客户端端口。 */
export interface McpClientPort {
    /** 拉工具清单：没有会话编号先握手，分页拉完；交还工具定义与新会话编号（有变化时）。 */
    listTools(server: McpServer, authToken: string | null, sessionId: string | null, signal: AbortSignal): Promise<Outcome<Sessioned<readonly McpToolDefinition[]>>>;

    /** 调工具：没有会话编号先握手；连接断了（没有 HTTP 响应）重新握手再试一次；交还调用结果与新会话编号（有变化时）。 */
    callTool(server: McpServer, authToken: string | null, sessionId: string | null, toolName: string, args: unknown, signal: AbortSignal): Promise<Outcome<Sessioned<unknown>>>;
}
