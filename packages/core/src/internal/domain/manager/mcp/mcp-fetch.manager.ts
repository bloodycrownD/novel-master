/**
 * MCP 工具清单拉取管理器：按编号读服务器 DTO（带已解析的 bearer 令牌与会话编号），
 * 经 `mcpProtocolRepository` 发起拉取，会话失效（HTTP 404 且此前带着会话）时清掉会话
 * 不带编号重发一次；成功后落新会话编号并把清单整体写回服务器行。同一服务器在途时
 * 共享同一次请求，结束后不保留。
 *
 * @module domain/manager/mcp/mcp-fetch.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Completed, Failed, type Outcome } from "@/api/common/errors/outcome.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { McpToolDefinition, Sessioned } from "@/api/model/mcp/mcp-tool-definition.js";
import { McpServerRules } from "@/api/model/mcp/mcp-server-rules.js";
import { McpFailureOps, type McpFailure } from "@/internal/domain/model/mcp/mcp-failure.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

export class McpFetchManager extends BaseManager {
    protected readonly row = "mcpFetchManager";

    private get mcpManager() { return this.container.get("mcpManager"); }
    // nm-style: keep-public — 容器依赖的取值属性。
    private get mcpProtocolRepository() { return this.container.get("mcpProtocolRepository"); }

    /** 每个服务器的在途拉取 Promise；请求结果落定（含落库）后移除。 */
    private readonly inFlight = new Map<string, Promise<InFlightRequest<readonly McpToolDefinition[]>>>();

    /**
     * 拉取指定服务器的工具清单并落库；同一服务器在途时返回同一个在途请求。
     * 返回的 Completed 值是落库后的那份清单；落库失败走 Failed。
     */
    // nm-style: keep-public — McpService.refreshTools 经取值属性转调，是服务端口的唯一生产入口。
    fetchToolsByServerId(serverId: string): Promise<InFlightRequest<readonly McpToolDefinition[]>> {
        const existing = this.inFlight.get(serverId);
        // nm-style: keep-branch — 在途命中直接交回同一请求，创建与落库主体保持平铺。
        if (existing != null) {
            return existing;
        }
        const requestPromise = this.mcpManager.queryById(serverId).then(async (got): Promise<InFlightRequest<readonly McpToolDefinition[]>> => {
            if (!got.ok) {
                return { result: Promise.resolve(new Failed(got.error)), abort: () => {} };
            }
            if (got.value == null) {
                return { result: Promise.resolve(new Failed(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP 服务器不存在: ${serverId}` }))), abort: () => {} };
            }
            const server = got.value;
            // nm-style: keep-branch — sse 不支持在发起前短路，后续会话与拉取主体保持平铺。
            if (!McpServerRules.isTransportSupported(server)) {
                return { result: Promise.resolve(new Failed(new AppError("INFRA_VALIDATION_FAILED", { detail: McpFailureOps.unsupportedTransport(server.transportType).detail }))), abort: () => {} };
            }
            const authToken = server.authToken;
            const initialSession = server.sessionId;
            let active: InFlightRequest<Sessioned<readonly McpToolDefinition[]>> | null = null;
            let aborted = false;
            const runRequest = (sessionId: string | null): Promise<Outcome<Sessioned<readonly McpToolDefinition[]>>> => {
                const request = this.mcpProtocolRepository.listTools(server, authToken, sessionId);
                active = request;
                if (aborted) {
                    request.abort();
                }
                return request.result;
            };
            const result = runRequest(initialSession).then(async (outcome): Promise<Outcome<readonly McpToolDefinition[]>> => {
                let final = outcome;
                if (outcome.kind === "failed" && initialSession != null && (outcome.error.cause as McpFailure | undefined)?.status === 404) {
                    await this.mcpManager.clearSession(server.id);
                    final = await runRequest(null);
                }
                if (final.kind === "completed") {
                    if (final.value.sessionId != null) {
                        await this.mcpManager.saveSession(server.id, final.value.sessionId);
                    }
                    const replaced = await this.mcpManager.replaceTools(server.id, final.value.value);
                    return replaced.ok ? new Completed(final.value.value) : new Failed(replaced.error);
                }
                return final;
            });
            return {
                result,
                abort: () => {
                    aborted = true;
                    active?.abort();
                },
            };
        });
        this.inFlight.set(serverId, requestPromise);
        void requestPromise.then((request) => request.result).finally(() => {
            this.inFlight.delete(serverId);
        });
        return requestPromise;
    }
}
