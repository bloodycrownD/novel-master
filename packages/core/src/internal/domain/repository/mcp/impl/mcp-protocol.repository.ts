/**
 * MCP 协议仓储：工具清单拉取 / 工具调用的编排。
 * 握手、请求、响应解析、分页与断线重试由 McpClient 负责；仓储只建取消信号、
 * 调客户端、把失败按服务器配置归类。不读表、不读密钥，
 * 地址 / 令牌 / 会话编号 / 超时都由调用方传入。
 *
 * @module domain/repository/mcp/impl/mcp-protocol.repository
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Failed } from "@/api/common/errors/outcome.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { McpFailureClassifier } from "@/internal/domain/component/mcp/mcp-failure-classifier.js";
import type { McpServerDto } from "@/api/model/mcp/mcp-server.dto.js";
import type { McpToolDefinition, Sessioned } from "@/api/model/mcp/mcp-tool-definition.js";
import type { McpClientPort } from "@/internal/infra/mcp/ports/mcp-client.port.js";
import type { McpProtocolPort } from "@/internal/domain/repository/mcp/port/mcp-protocol.port.js";
import { CoreContainer } from "@/api/registry/core-container.js";

/** 客户端失败按服务器配置归类：detail 取分类结果的原文，cause 保留分类结果供上层读 kind / action / status。 */
function toFailure(server: McpServerDto, error: AppError): Failed {
    const failure = McpFailureClassifier.classifyError(server, error.cause ?? error);
    return new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: failure.detail }, { cause: failure }));
}

export class McpProtocolRepository implements McpProtocolPort {
    /** MCP 客户端（取值属性：行体零参装配，测试经登记表 register 换假件）。 */
    private get mcpClient(): McpClientPort { return CoreContainer.get("mcpClient"); }

    /** 拉工具清单：有会话编号直接续用，没有就先握手；分页拉完拼成一份。返回新会话编号（有变化时）与工具定义。 */
    listTools(server: McpServerDto): InFlightRequest<Sessioned<readonly McpToolDefinition[]>> {
        return this.forward(server, this.mcpClient.listTools(server));
    }

    /** 调用 MCP 工具：停用的服务器前置短路；没有会话编号先握手；连接断了就重新握手再试一次。 */
    callTool(server: McpServerDto, toolName: string, args: unknown): InFlightRequest<Sessioned<unknown>> {
        if (server.enabled === false) {
            const detail = `MCP 服务器 ${server.id} 已停用`;
            return { result: Promise.resolve(new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail }, { cause: { kind: "server", action: "fix-config", detail } }))), abort: () => undefined };
        }
        return this.forward(server, this.mcpClient.callTool(server, toolName, args));
    }

    /** 转手客户端的在途请求：失败按服务器配置归类，取消与成功原样交还。 */
    forward<T>(server: McpServerDto, request: InFlightRequest<Sessioned<T>>): InFlightRequest<Sessioned<T>> {
        return { result: request.result.then((outcome) => (outcome.kind === "failed" ? toFailure(server, outcome.error) : outcome)), abort: request.abort };
    }


}
