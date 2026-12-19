/**
 * MCP OAuth 双端回调接缝：start 发起授权跳转，handleCallback 接住回调并完成
 * code 换 token，一次性授权状态无论成败都在收尾时清掉。SDK 的 OAuthClientProvider
 * 适配住 infra/mcp/impl/mcp-oauth-provider；本管理器只做配置守卫、Result 边界与
 * 状态收尾，密钥读写由 provider 自己经容器取密钥管理器。
 *
 * @module domain/manager/mcp/mcp-oauth
 */

import { auth, type FetchLike } from "@modelcontextprotocol/client";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { McpSecretRefs } from "@/api/model/mcp/mcp-secret-refs.js";
import type { McpServer } from "@/api/model/mcp/mcp-server.js";
import type { McpAuthType } from "@/api/model/mcp/mcp-server-rules.js";
import type { McpOAuth } from "@/internal/domain/repository/mcp/port/mcp-connection.port.js";
import { McpOAuthProvider, type McpOAuthCallback } from "@/internal/infra/mcp/impl/mcp-oauth-provider.js";

/** {@link McpOAuthFactory.create} 的装配依赖：按 serverId 查配置与可选的 fetch 注入。 */
export interface McpOAuthDeps {
    /** 服务器镜像列表（每次调用现读，与连接管理器同口径）。 */
    readonly listServers: () => readonly McpServer[];
    /** 授权服务器请求（discovery / DCR / token 端点）的 fetch 注入；缺省用全局 fetch。 */
    readonly fetchFn?: FetchLike;
}

export const McpOAuthFactory = {
    // nm-style: keep-public — 运行时与测试共用的装配入口。
    /** 构造 {@link McpOAuth} 双端回调接缝。 */
    create(deps: McpOAuthDeps): McpOAuth {
        // 联合收窄在守卫里判完，返回窄投影（url / authType）。
        const httpServer = async (serverId: string): Promise<Result<{ readonly url: string; readonly authType: McpAuthType }, AppError>> => {
            const config = deps.listServers().find((candidate) => candidate.id === serverId);
            if (config == null) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP 服务器未配置: ${serverId}` }));
            }
            if (config.transportType !== "http") {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP 服务器 ${config.id} 不是 HTTP 传输，无法走 OAuth 授权` }));
            }
            return Result.ok({ url: config.url, authType: config.authType });
        };
        return {
            /**
             * 发起授权：返回的 authorizeUrl 由调用方开浏览器。`forceReauthorization`
             * 是 start 语义的一部分：显式调用就是要重新授权，不让 SDK 拿 refresh_token
             * 静默刷新而跳过浏览器跳转。
             */
            async start(serverId: string, redirectUrl: string): Promise<Result<{ readonly authorizeUrl: string }, AppError>> {
                const server = await httpServer(serverId);
                if (!server.ok) {
                    return Result.err(server.error);
                }
                if (server.value.authType !== "oauth") {
                    return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP 服务器 ${serverId} 未配置 OAuth 鉴权` }));
                }
                const provider = await McpOAuthProvider.restore(McpSecretRefs.oauth(serverId), redirectUrl);
                try {
                    const outcome = await auth(provider, { serverUrl: server.value.url, forceReauthorization: true, ...(deps.fetchFn == null ? {} : { fetchFn: deps.fetchFn }) });
                    if (outcome !== "REDIRECT" || provider.authorizeUrl == null) {
                        return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: `OAuth start 未产生授权跳转: ${outcome}` }));
                    }
                    return Result.ok({ authorizeUrl: provider.authorizeUrl });
                } catch (error) {
                    return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth 授权发起失败: ${error instanceof Error ? error.message : String(error)}` }));
                }
            },
            // nm-style: keep-public — 双端回调入口：桌面 IPC handler 与移动 deep link service 只调它。
            /**
             * 接住回调完成 code 换 token：state 校验（CSRF）→ 官方 auth() 交换 →
             * 一次性状态无论成败都清掉。密钥管理器 infra 失败以 throw 冒出，由更上层
             * 的 IPC / service 边界收口。
             */
            async handleCallback(serverId: string, callback: McpOAuthCallback): Promise<Result<void, AppError>> {
                const server = await httpServer(serverId);
                if (!server.ok) {
                    return Result.err(server.error);
                }
                const provider = await McpOAuthProvider.restore(McpSecretRefs.oauth(serverId));
                const code = await provider.verifyCallback(callback);
                if (!code.ok) {
                    return Result.err(code.error);
                }
                try {
                    await auth(provider, { serverUrl: server.value.url, authorizationCode: code.value, ...(deps.fetchFn == null ? {} : { fetchFn: deps.fetchFn }) });
                    return Result.ok(undefined);
                } catch (error) {
                    return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `OAuth code 换 token 失败: ${error instanceof Error ? error.message : String(error)}` }));
                } finally {
                    try {
                        await provider.invalidateCredentials("verifier");
                    } catch {
                        // 清理失败不覆盖主结果：残留的 verifier / state 会被下次授权覆盖。
                    }
                }
            },
        };
    },
} as const;
