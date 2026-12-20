/**
 * 网站站点服务实现：逐方法转交 `websiteManager` / `oauthManager` / 校验零件。
 *
 * @module api/service/website/impl/website.service
 */

import { Result } from "@/api/common/errors/result.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { OAuthCallback } from "@/api/model/oauth/oauth-state.js";
import type { WebsiteChanges, WebsiteDeleteParams, WebsiteQueryParams, WebsiteSite } from "@/api/model/website/website-site.js";
import type { WebsiteSiteDto } from "@/api/model/website/website-site.dto.js";
import type { CurlCommandDraft, WebsiteRequest } from "@/api/model/website/website-request.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { CurlImportParser } from "@/internal/domain/component/website/curl-import.parser.js";
import { WebsiteSiteValidator } from "@/internal/domain/component/website/website-site.validator.js";
import type { WebsiteService } from "../port/website.port.js";

export class DefaultWebsiteService implements WebsiteService {
    private get websiteManager() { return CoreContainer.get("websiteManager"); }
    private get websiteApiKeyManager() { return CoreContainer.get("websiteApiKeyManager"); }
    private get websiteOauthManager() { return CoreContainer.get("websiteOauthManager"); }
    private get oauthManager() { return CoreContainer.get("oauthManager"); }

    queryByParams(params: WebsiteQueryParams): Promise<Result<readonly WebsiteSiteDto[], AppError>> {
        return this.websiteManager.queryByParams(params);
    }

    queryById(id: string): Promise<Result<WebsiteSiteDto | null, AppError>> {
        return this.websiteManager.queryById(id);
    }

    insert(site: WebsiteSite): Promise<Result<void, AppError>> {
        return this.websiteManager.insert(site);
    }

    updateByParams(changes: WebsiteChanges): Promise<Result<number, AppError>> {
        return this.websiteManager.updateByParams(changes);
    }

    deleteByParams(params: WebsiteDeleteParams): Promise<Result<number, AppError>> {
        return this.websiteManager.deleteByParams(params);
    }

    renameById(oldId: string, site: WebsiteSite): Promise<Result<void, AppError>> {
        return this.websiteManager.renameById(oldId, site);
    }

    setApiKey(id: string, key: string): Promise<Result<void, AppError>> {
        return this.websiteApiKeyManager.setApiKey(id, key);
    }

    clearApiKey(id: string): Promise<Result<void, AppError>> {
        return this.websiteApiKeyManager.clearApiKey(id);
    }

    restorePreset(id: string): Promise<Result<void, AppError>> {
        return this.websiteManager.restorePreset(id);
    }

    validateRequest(raw: unknown): Result<WebsiteRequest, AppError> {
        return WebsiteSiteValidator.validateRequest(raw);
    }

    parseCurlImport(text: string): Result<CurlCommandDraft, AppError> {
        return CurlImportParser.parseCommand(text);
    }

    async startOAuth(id: string, redirectUrl: string): Promise<Result<{ readonly authorizeUrl: string }, AppError>> {
        const host = await this.websiteOauthManager.oauthHost(id);
        if (!host.ok) {
            return Result.err(host.error);
        }
        return this.oauthManager.start(host.value, redirectUrl);
    }

    async handleOAuthCallback(id: string, callback: OAuthCallback): Promise<Result<void, AppError>> {
        const host = await this.websiteOauthManager.oauthHost(id);
        if (!host.ok) {
            return Result.err(host.error);
        }
        return this.oauthManager.handleCallback(host.value, callback);
    }
}
