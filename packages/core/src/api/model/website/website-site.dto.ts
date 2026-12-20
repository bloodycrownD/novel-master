/**
 * 网站站点读取 DTO：站点行（DO）的字段 + 是否存有 API Key / OAuth 是否已授权，
 * 并派生 `runnable`（启用，且 none、或 apiKey 且有密钥、或 oauth 且已授权）。
 *
 * @module api/model/website/website-site.dto
 */

import type { WebsiteAuthType } from "./website-site.js";
import type { WebsiteRequest } from "./website-request.js";
import type { WebsiteConfig, WebsiteSite } from "./website-site.js";

/** 一个站点的读取对象：DO 全字段 + 密钥 / 授权判定 + 可运行派生值。 */
export class WebsiteSiteDto {
    readonly id: string;
    readonly displayName: string;
    readonly description: string;
    readonly enabled: boolean;
    readonly authType: WebsiteAuthType;
    readonly config: WebsiteConfig;
    readonly request: WebsiteRequest;
    readonly createdAtMs: number;
    readonly updatedAtMs: number;
    /** 密钥表里是否存在该站点的 API Key。 */
    readonly hasApiKey: boolean;
    /** OAuth 授权状态是否已有令牌。 */
    readonly authorized: boolean;
    /** 启用，且鉴权要件齐备（none / apiKey 且有密钥 / oauth 且已授权）。 */
    readonly runnable: boolean;

    /** 由一行站点加上密钥/授权状态组装。 */
    constructor(site: WebsiteSite, hasApiKey: boolean, authorized: boolean) {
        this.id = site.id;
        this.displayName = site.displayName;
        this.description = site.description;
        this.enabled = site.enabled;
        this.authType = site.authType;
        this.config = site.config;
        this.request = site.request;
        this.createdAtMs = site.createdAtMs;
        this.updatedAtMs = site.updatedAtMs;
        this.hasApiKey = hasApiKey;
        this.authorized = authorized;
        this.runnable = site.enabled && (site.authType === "none" || (site.authType === "apiKey" && hasApiKey) || (site.authType === "oauth" && authorized));
    }
}
