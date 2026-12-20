/**
 * 网站站点 OAuth 管理器（登记行 `websiteOauthManager`）：把 OAuth 鉴权的站点包成通用 OAuth
 * 流程的宿主，并负责站点行上 OAuth 授权状态的读改写。
 *
 * @module domain/manager/website/website-oauth.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { OAuthState } from "@/api/model/oauth/oauth-state.js";
import type { WebsiteConfig } from "@/api/model/website/website-site.js";
import { WebsiteSiteValidator } from "@/internal/domain/component/website/website-site.validator.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { OAuthHost } from "@/internal/domain/manager/oauth/oauth.manager.js";

export class WebsiteOauthManager extends BaseManager {
    protected readonly row = "websiteOauthManager";

    private get websiteRepository() { return this.container.get("websiteRepository"); }

    /** OAuth 状态读改写（宿主 `save` 回调）：合并字段后写回行，字段为 undefined 即清除。 */
    private async saveOAuth(siteId: string, fields: Partial<OAuthState>): Promise<Result<OAuthState, AppError>> {
        const found = await this.websiteRepository.queryById(siteId);
        // nm-style: keep-branch — 授权状态读改写：前置校验错误提前返回，主体放后面。
        if (!found.ok) return Result.err(found.error);
        // nm-style: keep-branch — 授权状态读改写：前置校验错误提前返回，主体放后面。
        if (found.value == null) return Result.err(WebsiteSiteValidator.siteNotFound(siteId));
        const oauth = { ...found.value.config.oauth, ...fields };
        const config: WebsiteConfig = { ...found.value.config, oauth };
        const updated = await this.websiteRepository.updateByParams({ id: siteId, config });
        return updated.ok ? Result.ok(oauth) : Result.err(updated.error);
    }

    /** 把 OAuth 鉴权的站点包成 OAuth 流程宿主：给地址、当前授权状态和写回状态的办法。 */
    async oauthHost(siteId: string): Promise<Result<OAuthHost, AppError>> {
        const found = await this.websiteRepository.queryById(siteId);
        // nm-style: keep-branch — 宿主组装的前置校验，错误提前返回。
        if (!found.ok) return Result.err(found.error);
        const site = found.value;
        // nm-style: keep-branch — 宿主组装的前置校验，错误提前返回。
        if (site == null) return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `网站站点未配置: ${siteId}` }));
        // nm-style: keep-branch — 宿主组装的前置校验，错误提前返回。
        if (site.authType !== "oauth") return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `网站站点 ${siteId} 未配置 OAuth 鉴权` }));
        return Result.ok({ url: site.request.url, state: site.config.oauth ?? {}, save: (fields) => this.saveOAuth(siteId, fields) });
    }
}
