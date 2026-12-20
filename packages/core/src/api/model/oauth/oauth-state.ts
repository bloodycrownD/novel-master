/**
 * OAuth 授权流程共用的数据形状：宿主行上的授权状态，与回调载荷。
 * 宿主（MCP 服务器、网站站点）各自把状态放在自己的配置里；令牌会过期，不是长期凭证，
 * 所以不进密钥表，字段缺省即没有。
 *
 * @module api/model/oauth/oauth-state
 */

import type { OAuthDiscoveryState, StoredOAuthClientInformation, StoredOAuthTokens } from "@modelcontextprotocol/client";

/** 一份授权状态：注册出来的客户端信息、令牌、一次性校验码、回调地址、发现缓存。 */
export interface OAuthState {
    readonly client?: StoredOAuthClientInformation;
    /** 令牌；`expiresAtMs` 是换到令牌时按 `expires_in` 算出的过期时刻，没有 `expires_in` 即缺省。 */
    readonly tokens?: StoredOAuthTokens & { readonly expiresAtMs?: number };
    readonly codeVerifier?: string;
    readonly state?: string;
    readonly redirectUrl?: string;
    readonly discovery?: OAuthDiscoveryState;
}

/** 回调的原始载荷（桌面 loopback 处理器与手机端 deep link 原样透传的查询参数）。 */
export interface OAuthCallback {
    readonly code?: string;
    readonly state?: string;
    readonly error?: string;
}
