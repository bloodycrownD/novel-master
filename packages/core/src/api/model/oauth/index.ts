/**
 * OAuth 数据契约出口（`@novel-master/core/model/oauth`）：授权状态与回调载荷。
 * 流程走 `@novel-master/core/registry` 的 `oauthManager`。
 *
 * @module api/model/oauth
 */

export type { OAuthCallback, OAuthState } from "./oauth-state.js";
