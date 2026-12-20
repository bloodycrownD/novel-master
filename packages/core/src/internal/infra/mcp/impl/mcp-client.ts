/**
 * MCP 客户端：打开一次临时会话。续用已有会话编号时不握手；没有编号时握手并套连接预算。
 * 调用方取消与失败分开交还；失败只交还原始抛出物，归类由上层做。
 *
 * @module infra/mcp/impl/mcp-client
 */

import { RequestAbort } from "@/api/common/cancel/request-abort.js";
import type { McpServer } from "@/api/model/mcp/mcp-server.js";
import { McpTransportError } from "@/internal/infra/mcp/ports/mcp-transport.port.js";
import type { McpClientOpen, McpClientPort } from "@/internal/infra/mcp/ports/mcp-client.port.js";
import { OfficialMcpClient } from "@/internal/infra/mcp/impl/official-mcp-client.js";

/** 单台服务器握手这一段的预算上限。 */
const MCP_CONNECT_BUDGET_MS = 8_000;

/** 新建会话的握手：套连接预算。调用方的信号先触发算取消，预算到期算连接失败。 */
async function handshakeWithBudget(server: McpServer, authToken: string | null, parentSignal: AbortSignal): Promise<McpClientOpen> {
    const budgetMs = Math.min(server.settings.timeoutMs, MCP_CONNECT_BUDGET_MS);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), budgetMs);
    const onParentAbort = (): void => {
        controller.abort();
    };
    if (parentSignal.aborted) {
        controller.abort();
    } else {
        parentSignal.addEventListener("abort", onParentAbort);
    }
    try {
        return { ok: true, client: await OfficialMcpClient.connect({ url: server.url, authToken, timeoutMs: server.settings.timeoutMs }, controller.signal) };
    } catch (error) {
        if (parentSignal.aborted) {
            return { ok: false, cancelled: true, error };
        }
        if (RequestAbort.isAbortLikeError(error) || controller.signal.aborted) {
            return { ok: false, cancelled: false, error: new McpTransportError(`连接 ${budgetMs}ms 预算内未完成握手，已中止在途请求`) };
        }
        return { ok: false, cancelled: false, error };
    } finally {
        clearTimeout(timer);
        parentSignal.removeEventListener("abort", onParentAbort);
    }
}

export class McpClient implements McpClientPort {
    /** 打开一次会话：会话编号非空直接续用不握手，否则握手并套连接预算；调用方信号触发一律算取消。 */
    async open(server: McpServer, authToken: string | null, sessionId: string | null, parentSignal: AbortSignal): Promise<McpClientOpen> {
        if (sessionId == null) {
            return handshakeWithBudget(server, authToken, parentSignal);
        }
        try {
            return { ok: true, client: await OfficialMcpClient.connect({ url: server.url, authToken, timeoutMs: server.settings.timeoutMs, sessionId }, parentSignal) };
        } catch (error) {
            if (RequestAbort.isAbortLikeError(error) || parentSignal.aborted) {
                return { ok: false, cancelled: true, error };
            }
            return { ok: false, cancelled: false, error };
        }
    }
}
