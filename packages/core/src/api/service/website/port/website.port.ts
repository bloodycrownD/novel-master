/**
 * 网站站点服务端口（`@novel-master/core/service/website`）：段内唯一消费门面。
 *
 * 站点行与配置走管理器；请求发送只经 website 工具内部消费；请求校验与 curl
 * 导入解析是保存页两端的共用纯函数入口；OAuth 启停交 oauth 管理器。
 *
 * @module api/service/website/port/website.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { OAuthCallback } from "@/api/model/oauth/oauth-state.js";
import type { WebsiteQueryParams, WebsiteChanges, WebsiteDeleteParams, WebsiteSite } from "@/api/model/website/website-site.js";
import type { WebsiteSiteDto } from "@/api/model/website/website-site.dto.js";
import type { CurlCommandDraft, WebsiteRequest } from "@/api/model/website/website-request.js";

/** 网站站点服务：站点 CRUD、密钥 / 出厂恢复、校验 / curl 解析与 OAuth 启停。 */
export interface WebsiteService {
    queryByParams(params: WebsiteQueryParams): Promise<Result<readonly WebsiteSiteDto[], AppError>>;
    queryById(id: string): Promise<Result<WebsiteSiteDto | null, AppError>>;
    insert(site: WebsiteSite): Promise<Result<void, AppError>>;
    updateByParams(changes: WebsiteChanges): Promise<Result<number, AppError>>;
    deleteByParams(params: WebsiteDeleteParams): Promise<Result<number, AppError>>;
    renameById(oldId: string, site: WebsiteSite): Promise<Result<void, AppError>>;
    setApiKey(id: string, key: string): Promise<Result<void, AppError>>;
    clearApiKey(id: string): Promise<Result<void, AppError>>;
    restorePreset(id: string): Promise<Result<void, AppError>>;
    validateRequest(raw: unknown): Result<WebsiteRequest, AppError>;
    parseCurlImport(text: string): Result<CurlCommandDraft, AppError>;
    startOAuth(id: string, redirectUrl: string): Promise<Result<{ readonly authorizeUrl: string }, AppError>>;
    handleOAuthCallback(id: string, callback: OAuthCallback): Promise<Result<void, AppError>>;
}
