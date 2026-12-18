/**
 * MCP OAuth 双端回调接缝（spec §八）：start 发起授权腿、handleCallback 接住
 * 回调完成 code 换 token。SDK `OAuthClientProvider` 契约本体住
 * `infra/mcp/impl/mcp-oauth-provider`（{@link OfficialMcpClient} 同域先例：
 * SDK 契约适配住 infra/mcp/impl，getter 形态的官方契约方法不经 manager 树的
 * 取件守卫）；本管理器只做编排——配置守卫、Result 边界、一次性状态收尾。
 * SKSP 单键存取走密钥库出口（secretStore 行经取值属性现取，mcp 行宿主同口径）。
 *
 * @module domain/manager/mcp/mcp-oauth
 */

import { auth, type FetchLike } from "@modelcontextprotocol/client";
import { CoreContainer } from "@/api/registry/core-container.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { SecretStore } from "@/api/driver/sksp.js";
import type { McpAuthType, McpServerConfig } from "@/api/model/mcp/mcp-server-config.js";
import { McpSecretRefs } from "@/internal/domain/repository/mcp/port/mcp-config-store.port.js";
import type { McpOAuth } from "@/internal/domain/repository/mcp/port/mcp-connection.port.js";
import { McpOAuthProvider, type McpOAuthCallback } from "@/internal/infra/mcp/impl/mcp-oauth-provider.js";

/** {@link McpOAuthFactory.create} 的装配依赖（最窄读接缝，照 McpConnectionManagerDeps 先例）。 */
export interface McpOAuthDeps {
    /** 归一配置列表（每次调用现读，与连接管理器同口径；按 serverId 查 http 端点）。 */
    readonly listServers: () => readonly McpServerConfig[];
    /** 授权服务器请求（discovery / DCR / token 端点）的 fetch 注入；缺省用全局 fetch。 */
    readonly fetchFn?: FetchLike;
}

/**
 * nm-style: keep-public — spec §八指定的装配形态（McpOAuthFactory.create(deps)）；
 * 生产消费在 mcp 行宿主（McpRuntime），测试经 CoreServices.register("secretStore", …) 换装。
 */
export const McpOAuthFactory = {
    /** 密钥库出口（secretStore 行）：OAuth 全部会话状态的单键存储，调用时现取。 */
    get secretStore(): SecretStore {
        return CoreContainer.get("compositeSecretStore");
    },

    /** 构造 {@link McpOAuth} 双端回调接缝：start 发起授权腿、handleCallback 接住回调完成交换。 */
    create(deps: McpOAuthDeps): McpOAuth {
        // 密钥库出口在 create 里现取一份（mcp 行宿主构造器同款先例）：接缝方法里的
        // this 是返回的接缝对象，不能回指工厂取件。
        const secretStore = this.secretStore;
        // 联合收窄不穿 Result：守卫在闭包内判完，返回窄投影（url / authType）。
        const httpServer = async (serverId: string): Promise<Result<{ readonly url: string; readonly authType: McpAuthType }, AppError>> => {
            const config = deps.listServers().find((candidate) => candidate.id === serverId);
            if (config == null) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP 服务器未配置: ${serverId}` }));
            }
            if (config.transport.type !== "http") {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP 服务器 ${config.id} 不是 HTTP 传输，无法走 OAuth 授权` }));
            }
            return Result.ok({ url: config.transport.url, authType: config.auth.type });
        };
        return {
            /**
             * 发起授权：返回的 authorizeUrl 由调用方开浏览器（桌面 shell.openExternal
             * + 本地 loopback server，移动 Linking.openURL）。`forceReauthorization`
             * 是 start 语义的一部分——UI 调 start 就是显式要重新授权，不让 SDK 拿
             * refresh_token 静默刷新而跳过浏览器跳转。
             */
            async start(serverId: string, redirectUrl: string): Promise<Result<{ readonly authorizeUrl: string }, AppError>> {
                const server = await httpServer(serverId);
                if (!server.ok) {
                    return Result.err(server.error);
                }
                if (server.value.authType !== "oauth") {
                    return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP 服务器 ${serverId} 未配置 OAuth 鉴权` }));
                }
                const provider = await McpOAuthProvider.restore(McpSecretRefs.oauth(serverId), secretStore, redirectUrl);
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
            // nm-style: keep-public — spec §八指定的双端回调入口（桌面 IPC handler / 移动 deep link service 只调它）。
            /**
             * 接住回调完成 code 换 token：state 校验（CSRF）→ 官方 auth() 交换 →
             * 一次性状态（verifier + state）无论成败都清掉。SKSP infra 失败以
             * throw 冒出、由更上层的 IPC / service 边界收口（与配置 store 同口径）。
             */
            async handleCallback(serverId: string, callback: McpOAuthCallback): Promise<Result<void, AppError>> {
                const server = await httpServer(serverId);
                if (!server.ok) {
                    return Result.err(server.error);
                }
                const provider = await McpOAuthProvider.restore(McpSecretRefs.oauth(serverId), secretStore);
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
                        // 清理失败不覆盖主结果：残留的 verifier / state 会被下次授权覆盖
                    }
                }
            },
        };
    },
} as const;
