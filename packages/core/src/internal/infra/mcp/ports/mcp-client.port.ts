/**
 * MCP 客户端端口：拉工具清单与调工具。服务器读出对象上带着令牌与会话编号，没有编号时客户端自己握手。
 * 与 HTTP 客户端同形：返回在途请求，调用方可等结果、可终止。
 * 失败只交还带原始响应的传输错误，归类由上层做。
 *
 * @module infra/mcp/ports/mcp-client.port
 */

import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { McpToolDefinition, Sessioned } from "@/api/model/mcp/mcp-tool-definition.js";
import type { McpServerDto } from "@/api/model/mcp/mcp-server.dto.js";

/** MCP 协议客户端端口。 */
export interface McpClientPort {
    /** 拉工具清单：没有会话编号先握手，分页拉完；交还工具定义与新会话编号（有变化时）。 */
    listTools(server: McpServerDto): InFlightRequest<Sessioned<readonly McpToolDefinition[]>>;

    /** 调工具：没有会话编号先握手；连接断了（没有 HTTP 响应）重新握手再试一次；交还调用结果与新会话编号（有变化时）。 */
    callTool(server: McpServerDto, toolName: string, args: unknown): InFlightRequest<Sessioned<unknown>>;
}
