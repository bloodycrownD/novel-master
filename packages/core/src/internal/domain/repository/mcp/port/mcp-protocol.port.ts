/**
 * MCP 协议仓储端口：工具清单拉取 / 工具调用的网络层。
 * 端口方法只收调用方传入的参数，不读表、不读密钥。
 *
 * @module domain/repository/mcp/port/mcp-protocol.port
 */

import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { McpServerDto } from "@/api/model/mcp/mcp-server.dto.js";
import type { McpToolDefinition, Sessioned } from "@/api/model/mcp/mcp-tool-definition.js";

/** MCP 协议网络层：工具请求。 */
export interface McpProtocolPort {
    /** 拉工具清单：有会话编号直接请求，没有就先握手。返回新会话编号（有变化时）与工具定义。 */
    listTools(server: McpServerDto): InFlightRequest<Sessioned<readonly McpToolDefinition[]>>;
    /** 调用 MCP 工具：没有会话编号先握手；连接级失败重握手重试一次；会话失效失败交还调用方处理。 */
    callTool(server: McpServerDto, toolName: string, args: unknown): InFlightRequest<Sessioned<unknown>>;
}
