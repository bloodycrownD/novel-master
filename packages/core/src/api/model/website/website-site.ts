/**
 * 网站站点模型：`web_site` 表的一行（DO）与查询 / 修改 / 删除条件。
 *
 * 站点配置只存密钥引用与 OAuth 授权态，明文密钥住密钥表；请求模板本体
 * 住 `request_json`（构造函数保留请求对象，落库由仓储序列化）。
 *
 * @module api/model/website/website-site
 */

/** 网站工具对模型暴露的名字（注册表 / 公告 / 文案共用）。 */
export const WEBSITE_TOOL_NAME = "website";

/** 内置 DuckDuckGo 站点编号（固定走 HTML 解析管理器，不看请求模板）。 */
export const DUCKDUCKGO_SITE_ID = "duckduckgo";

/** 站点编号规则：与 MCP 服务器编号同一套（英文字母、数字、单个下划线分隔）。 */
export const WEBSITE_ID_PATTERN = /^[A-Za-z0-9]+(_[A-Za-z0-9]+)*$/;

/** 站点鉴权方式：无鉴权 / API Key 头内插 / OAuth 访问令牌内插。 */
export type WebsiteAuthType = "none" | "apiKey" | "oauth";

import type { OAuthState } from "@/api/model/oauth/oauth-state.js";
import type { WebsiteRequest } from "./website-request.js";

/** 站点配置列（`config_json`）：API Key 放哪个请求头、API Key 引用与 OAuth 授权状态。 */
export interface WebsiteConfig {
    /** API Key 放在哪个请求头：缺省是 `Authorization: Bearer <key>`；给了头名就把原始密钥放进该头（如 `X-Subscription-Token`）。 */
    readonly apiKeyHeader?: string;
    /** 密钥表引用 `website/{id}/apiKey`；没有保存过密钥时缺省。 */
    readonly apiKeyRef?: string;
    readonly oauth?: OAuthState;
}

/** 查询条件：字段都可省略，传了才作为 WHERE 条件。 */
export interface WebsiteQueryParams {
    readonly ids?: readonly string[];
    readonly enabled?: boolean;
}

/** 改一行：id 指明改哪一行，其余列只有传了才改。 */
export interface WebsiteChanges {
    readonly id: string;
    readonly displayName?: string;
    readonly description?: string;
    readonly enabled?: boolean;
    readonly authType?: WebsiteAuthType;
    readonly config?: WebsiteConfig;
    readonly request?: WebsiteRequest;
    readonly updatedAtMs?: number;
}

/** 删除条件：id 或 ids，全空不发语句。 */
export interface WebsiteDeleteParams {
    readonly id?: string;
    readonly ids?: readonly string[];
}

/** 一个网站站点：站点定义、鉴权方式、配置与请求模板。 */
export class WebsiteSite {
    readonly id: string;
    readonly displayName: string;
    readonly description: string;
    readonly enabled: boolean;
    readonly authType: WebsiteAuthType;
    readonly config: WebsiteConfig;
    readonly request: WebsiteRequest;
    readonly createdAtMs: number;
    readonly updatedAtMs: number;

    /** 新建一行：不带时间与配置（配置默认空，创建与更新时间取当前时间）。 */
    constructor(id: string, displayName: string, description: string, enabled: boolean, authType: WebsiteAuthType, request: WebsiteRequest);
    /** 已有的一行：库里的行，或由它改出来的行。 */
    constructor(id: string, displayName: string, description: string, enabled: boolean, authType: WebsiteAuthType, config: WebsiteConfig, request: WebsiteRequest, createdAtMs: number, updatedAtMs: number);
    constructor(
        ...args:
            | [string, string, string, boolean, WebsiteAuthType, WebsiteRequest]
            | [string, string, string, boolean, WebsiteAuthType, WebsiteConfig, WebsiteRequest, number, number]
    ) {
        if (args.length === 6) {
            const now = Date.now();
            args = [args[0], args[1], args[2], args[3], args[4], {}, args[5], now, now];
        }
        [this.id, this.displayName, this.description, this.enabled, this.authType, this.config, this.request, this.createdAtMs, this.updatedAtMs] = args;
    }

    /** 由这一行改出新的行：只换给出的字段，其余照旧；更新时间取当前，创建时间不传就沿用。 */
    with(changes: Partial<Omit<WebsiteSite, "createdAtMs" | "updatedAtMs">> & { readonly createdAtMs?: number }): WebsiteSite {
        return Object.assign(Object.create(Object.getPrototypeOf(this)), this, changes, { updatedAtMs: Date.now() });
    }
}
