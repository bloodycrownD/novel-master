/**
 * 网站站点 API Key 管理器（登记行 `websiteApiKeyManager`）：写 / 清 apiKey 鉴权站点的密钥，
 * 密钥加密存密钥表，引用登记在站点行的配置里。只对鉴权方式是 apiKey 的站点生效。
 *
 * @module domain/manager/website/website-apikey.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { WebsiteSecretRefs } from "@/api/model/website/website-secret-refs.js";
import type { WebsiteConfig } from "@/api/model/website/website-site.js";
import { WebsiteSiteValidator } from "@/internal/domain/component/website/website-site.validator.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

export class WebsiteApiKeyManager extends BaseManager {
    protected readonly row = "websiteApiKeyManager";

    private get websiteRepository() { return this.container.get("websiteRepository"); }
    private get secretManager() { return this.container.get("secretManager"); }

    /** 保存站点 API Key：写密钥表并登记 `config.apiKeyRef`（同一事务）。 */
    async setApiKey(siteId: string, key: string): Promise<Result<void, AppError>> {
        const trimmed = key.trim();
        // nm-style: keep-branch — 入参不合法提前返回，写密钥的事务放后面。
        if (trimmed.length === 0) {
            return Result.err(new AppError("TOOL_WEBSITE_INVALID_ARGUMENT", { descriptor: { key: "error.tool.website_api_key_required" } }));
        }
        return this.transactional(async (self) => {
            const found = await self.websiteRepository.queryById(siteId);
            // nm-style: keep-branch — 前置校验的错误提前返回，写密钥的事务主体放后面。
            if (!found.ok) {
                return Result.err(found.error);
            }
            // nm-style: keep-branch — 前置校验的错误提前返回，写密钥的事务主体放后面。
            if (found.value == null) {
                return Result.err(WebsiteSiteValidator.siteNotFound(siteId));
            }
            // nm-style: keep-branch — 前置校验的错误提前返回，写密钥的事务主体放后面。
            if (found.value.authType !== "apiKey") {
                return Result.err(WebsiteSiteValidator.apiKeyNotApplicable(siteId));
            }
            const ref = WebsiteSecretRefs.apiKey(siteId);
            const saved = await self.secretManager.insertByRef(ref, trimmed);
            if (!saved.ok) {
                return Result.err(saved.error);
            }
            const config: WebsiteConfig = { ...found.value.config, apiKeyRef: ref };
            const updated = await self.websiteRepository.updateByParams({ id: siteId, config });
            return updated.ok ? Result.ok(undefined) : Result.err(updated.error);
        });
    }

    /** 清除站点 API Key：删密钥表里行上登记的那个引用并清掉 `config.apiKeyRef`（同一事务）。 */
    async clearApiKey(siteId: string): Promise<Result<void, AppError>> {
        return this.transactional(async (self) => {
            const found = await self.websiteRepository.queryById(siteId);
            // nm-style: keep-branch — 前置校验的错误提前返回，清密钥的事务主体放后面。
            if (!found.ok) {
                return Result.err(found.error);
            }
            // nm-style: keep-branch — 前置校验的错误提前返回，清密钥的事务主体放后面。
            if (found.value == null) {
                return Result.err(WebsiteSiteValidator.siteNotFound(siteId));
            }
            // nm-style: keep-branch — 前置校验的错误提前返回，清密钥的事务主体放后面。
            if (found.value.authType !== "apiKey") {
                return Result.err(WebsiteSiteValidator.apiKeyNotApplicable(siteId));
            }
            const deleted = await self.secretManager.deleteByRefs(found.value.config.apiKeyRef != null ? [found.value.config.apiKeyRef] : []);
            if (!deleted.ok) {
                return Result.err(deleted.error);
            }
            const config: WebsiteConfig = {
                ...(found.value.config.apiKeyHeader != null ? { apiKeyHeader: found.value.config.apiKeyHeader } : {}),
                ...(found.value.config.oauth != null ? { oauth: found.value.config.oauth } : {}),
            };
            const updated = await self.websiteRepository.updateByParams({ id: siteId, config });
            return updated.ok ? Result.ok(undefined) : Result.err(updated.error);
        });
    }
}
