/**
 * MCP 客户端端口：打开一次临时会话（续用已有会话编号，或握手建新会话），
 * 把成功 / 调用方取消 / 失败（原始抛出物）三种结果交还调用方。
 *
 * @module infra/mcp/ports/mcp-client.port
 */

import type { McpServer } from "@/api/model/mcp/mcp-server.js";
import type { OfficialMcpClient } from "@/internal/infra/mcp/impl/official-mcp-client.js";

/** 打开临时会话的结果：成功拿到客户端，或失败（cancelled 标记是不是调用方取消；错误原样交还，由调用方归类）。 */
export type McpClientOpen =
    | { readonly ok: true; readonly client: OfficialMcpClient }
    | { readonly ok: false; readonly cancelled: boolean; readonly error: unknown };

/** 打开 MCP 客户端会话的端口。 */
export interface McpClientPort {
    /** 打开一次临时会话：会话编号非空直接续用不握手，否则握手并套连接预算。 */
    open(server: McpServer, authToken: string | null, sessionId: string | null, parentSignal: AbortSignal): Promise<McpClientOpen>;
}
