/**
 * 网站站点管理器（登记行 `websiteManager`）：站点行的读写与 DTO 组装、
 * API Key / OAuth 状态维护、换编号事务与出厂模板恢复。
 *
 * 站点配置 `config_json` 里的 `apiKeyRef` 与 `oauth` 只由写 / 清密钥和授权
 * 流程改，普通改配置保留行上的旧值；删除站点时同一事务清掉密钥。
 *
 * @module domain/manager/website/website.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { OAuthState } from "@/api/model/oauth/oauth-state.js";
import { WebsiteSecretRefs } from "@/api/model/website/website-secret-refs.js";
import { WEBSITE_PRESET_SITES } from "@/api/model/website/website-preset-sites.js";
import { WebsiteSite, type WebsiteChanges, type WebsiteConfig, type WebsiteDeleteParams, type WebsiteQueryParams } from "@/api/model/website/website-site.js";
import { WebsiteSiteDto } from "@/api/model/website/website-site.dto.js";
import { WebsiteSiteValidator } from "@/internal/domain/component/website/website-site.validator.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { OAuthHost } from "@/internal/domain/manager/oauth/oauth.manager.js";

/** 网站站点未找到的统一错误（`TOOL_WEBSITE_INVALID_ARGUMENT` 描述符 `error.tool.website_site_not_found`）。 */
const siteNotFound = (siteId: string): AppError =>
    new AppError("TOOL_WEBSITE_INVALID_ARGUMENT", { descriptor: { key: "error.tool.website_site_not_found", params: { site: siteId } } });

export class WebsiteManager extends BaseManager {
    protected readonly row = "websiteManager";

    private get websiteRepository() { return this.container.get("websiteRepository"); }
    private get secretManager() { return this.container.get("secretManager"); }

    /** 按条件读站点行并组装 DTO：一批读出密钥表判断有无 API Key，OAuth 授权态看行上令牌。 */
    async queryByParams(params: WebsiteQueryParams = {}): Promise<Result<WebsiteSiteDto[], AppError>> {
        const listed = await this.websiteRepository.queryByParams(params);
        if (!listed.ok) {
            return Result.err(listed.error);
        }
        const refs = new Set<string>();
        for (const site of listed.value) {
            if (site.config.apiKeyRef != null) {
                refs.add(site.config.apiKeyRef);
            }
        }
        let secrets: Readonly<Record<string, string>> = {};
        if (refs.size !== 0) {
            try {
                const found = await this.secretManager.queryByRefs([...refs]);
                if (found.ok) {
                    secrets = found.value;
                }
            } catch {
                // 密钥读取异常按没有密钥处理，不中断读行。
            }
        }
        return Result.ok(
            listed.value.map((site) => new WebsiteSiteDto(
                site,
                site.config.apiKeyRef != null && secrets[site.config.apiKeyRef] != null,
                site.config.oauth?.tokens != null,
            )),
        );
    }

    /** 按编号点查一行 DTO；没有返回 null。 */
    async queryById(id: string): Promise<Result<WebsiteSiteDto | null, AppError>> {
        const found = await this.queryByParams({ ids: [id] });
        return found.ok ? Result.ok(found.value[0] ?? null) : Result.err(found.error);
    }

    /** 新建站点行：校验 → 落库（主键拦重复）；不写密钥。 */
    async insert(site: WebsiteSite): Promise<Result<void, AppError>> {
        const validated = WebsiteSiteValidator.validateSite(site);
        if (!validated.ok) {
            return Result.err(validated.error);
        }
        return this.websiteRepository.insert(site);
    }

    /** 改一行：只改传了值的列；配置里能改的只有 API Key 请求头名，`apiKeyRef` / `oauth` 保留行上的。 */
    async updateByParams(changes: WebsiteChanges): Promise<Result<number, AppError>> {
        const validated = WebsiteSiteValidator.validateChanges(changes);
        if (!validated.ok) {
            return Result.err(validated.error);
        }
        let next = changes;
        if (changes.config !== undefined) {
            const existing = await this.websiteRepository.queryById(changes.id);
            if (!existing.ok) {
                return Result.err(existing.error);
            }
            const existingConfig = existing.value?.config;
            const config: WebsiteConfig = {
                ...(changes.config.apiKeyHeader != null ? { apiKeyHeader: changes.config.apiKeyHeader } : {}),
                ...(existingConfig?.apiKeyRef != null ? { apiKeyRef: existingConfig.apiKeyRef } : {}),
                ...(existingConfig?.oauth != null ? { oauth: existingConfig.oauth } : {}),
            };
            next = { ...changes, config };
        }
        return this.websiteRepository.updateByParams(next);
    }

    /** 按条件删行：同一事务清掉这些行上登记的 API Key 密钥（OAuth 状态在行上，随行一起没了）。 */
    async deleteByParams(params: WebsiteDeleteParams): Promise<Result<number, AppError>> {
        return this.transactional(async (self) => {
            const listed = await self.websiteRepository.queryByParams({ ...(params.id != null ? { ids: [params.id] } : {}), ...(params.ids != null ? { ids: params.ids } : {}) });
            if (!listed.ok) {
                return Result.err(listed.error);
            }
            const refs = listed.value.flatMap((site) => (site.config.apiKeyRef != null ? [site.config.apiKeyRef] : []));
            const removed = await self.websiteRepository.deleteByParams(params);
            if (!removed.ok) {
                return Result.err(removed.error);
            }
            if (refs.length !== 0) {
                const cleared = await self.secretManager.deleteByRefs(refs);
                if (!cleared.ok) {
                    return Result.err(cleared.error);
                }
            }
            return Result.ok(removed.value);
        });
    }

    /** 换编号：同一事务搬 API Key 引用、改主键行并清旧引用；任何一步失败整体回滚。 */
    async renameById(oldId: string, site: WebsiteSite): Promise<Result<void, AppError>> {
        const validated = WebsiteSiteValidator.validateSite(site);
        if (!validated.ok) {
            return Result.err(validated.error);
        }
        return this.transactional(async (self) => {
            const previous = await self.websiteRepository.queryById(oldId);
            if (!previous.ok) {
                return Result.err(previous.error);
            }
            const existing = previous.value;
            // nm-style: keep-branch — 换编号事务里的前置校验：错误提前返回，保持事务主体平铺。
            if (existing == null) {
                return Result.err(siteNotFound(oldId));
            }
            if (oldId === site.id) {
                const updated = await self.websiteRepository.updateByParams({
                    id: site.id,
                    displayName: site.displayName,
                    description: site.description,
                    enabled: site.enabled,
                    authType: site.authType,
                    config: existing.config,
                    request: site.request,
                    updatedAtMs: Date.now(),
                });
                return updated.ok ? Result.ok(undefined) : Result.err(updated.error);
            }
            const target = await self.websiteRepository.queryById(site.id);
            if (!target.ok) {
                return Result.err(target.error);
            }
            if (target.value != null) {
                return Result.err(new AppError("TOOL_WEBSITE_INVALID_ARGUMENT", { detail: `网站站点 ID 已存在: ${site.id}` }));
            }
            const oldRef = existing.config.apiKeyRef;
            const newRef = WebsiteSecretRefs.apiKey(site.id);
            let keyPlain: string | null = null;
            if (oldRef != null) {
                const oldSecret = await self.secretManager.queryByRef(oldRef);
                if (!oldSecret.ok) {
                    return Result.err(oldSecret.error);
                }
                keyPlain = oldSecret.value;
            }
            if (keyPlain != null) {
                const copied = await self.secretManager.insertByRef(newRef, keyPlain);
                if (!copied.ok) {
                    return Result.err(copied.error);
                }
            }
            const config: WebsiteConfig = {
                ...(site.config.apiKeyHeader != null ? { apiKeyHeader: site.config.apiKeyHeader } : {}),
                ...(keyPlain != null ? { apiKeyRef: newRef } : {}),
                ...(existing.config.oauth != null ? { oauth: existing.config.oauth } : {}),
            };
            const row = site.with({ config, createdAtMs: existing.createdAtMs });
            const inserted = await self.websiteRepository.insert(row);
            if (!inserted.ok) {
                return Result.err(inserted.error);
            }
            const deleted = await self.websiteRepository.deleteByParams({ id: oldId });
            if (!deleted.ok) {
                return Result.err(deleted.error);
            }
            const cleared = await self.secretManager.deleteByRefs(oldRef != null ? [oldRef] : []);
            if (!cleared.ok) {
                return Result.err(cleared.error);
            }
            return Result.ok(undefined);
        });
    }

    /** 保存站点 API Key：写密钥表并登记 `config.apiKeyRef`（同一事务）。 */
    async setApiKey(siteId: string, key: string): Promise<Result<void, AppError>> {
        const trimmed = key.trim();
        // nm-style: keep-branch — 入参不合法提前返回，写密钥的事务放后面。
        if (trimmed.length === 0) {
            return Result.err(new AppError("TOOL_WEBSITE_INVALID_ARGUMENT", { descriptor: { key: "error.tool.website_api_key_required" } }));
        }
        return this.transactional(async (self) => {
            const found = await self.websiteRepository.queryById(siteId);
            if (!found.ok) {
                return Result.err(found.error);
            }
            if (found.value == null) {
                return Result.err(siteNotFound(siteId));
            }
            // nm-style: keep-branch — 前置校验的错误提前返回，写密钥的事务主体放后面。
            if (found.value.authType !== "apiKey") {
                return Result.err(new AppError("TOOL_WEBSITE_INVALID_ARGUMENT", { descriptor: { key: "error.tool.website_api_key_not_applicable", params: { site: siteId } } }));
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

    /** 清除站点 API Key：删密钥表对应引用并清掉行上的 `apiKeyRef`（同一事务）。 */
    async clearApiKey(siteId: string): Promise<Result<void, AppError>> {
        return this.transactional(async (self) => {
            const found = await self.websiteRepository.queryById(siteId);
            if (!found.ok) {
                return Result.err(found.error);
            }
            if (found.value == null) {
                return Result.err(siteNotFound(siteId));
            }
            // nm-style: keep-branch — 前置校验的错误提前返回，清密钥的事务主体放后面。
            if (found.value.authType !== "apiKey") {
                return Result.err(new AppError("TOOL_WEBSITE_INVALID_ARGUMENT", { descriptor: { key: "error.tool.website_api_key_not_applicable", params: { site: siteId } } }));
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

    /** 按出厂定义覆盖站点内容字段；编号不是出厂编号就报错，保留行上的密钥 / OAuth 配置。 */
    async restorePreset(siteId: string): Promise<Result<void, AppError>> {
        const preset = WEBSITE_PRESET_SITES.find((entry) => entry.id === siteId);
        // nm-style: keep-branch — 入参不合法提前返回，读行与覆盖放后面。
        if (preset == null) {
            return Result.err(new AppError("TOOL_WEBSITE_INVALID_ARGUMENT", { descriptor: { key: "error.tool.website_preset_not_found", params: { site: siteId } } }));
        }
        const found = await this.websiteRepository.queryById(siteId);
        if (!found.ok) {
            return Result.err(found.error);
        }
        if (found.value == null) {
            return Result.err(siteNotFound(siteId));
        }
        const updated = await this.websiteRepository.updateByParams({
            id: siteId,
            displayName: preset.displayName,
            description: preset.description,
            authType: preset.authType,
            config: { ...found.value.config, apiKeyHeader: preset.config?.apiKeyHeader },
            request: preset.request,
            updatedAtMs: Date.now(),
        });
        return updated.ok ? Result.ok(undefined) : Result.err(updated.error);
    }

    /** OAuth 状态读改写（宿主 `save` 回调）：合并字段后写回行，字段为 undefined 即清除。 */
    private async saveOAuth(siteId: string, fields: Partial<OAuthState>): Promise<Result<OAuthState, AppError>> {
        const found = await this.websiteRepository.queryById(siteId);
        if (!found.ok) {
            return Result.err(found.error);
        }
        if (found.value == null) {
            return Result.err(siteNotFound(siteId));
        }
        const oauth = { ...found.value.config.oauth, ...fields };
        const config: WebsiteConfig = { ...found.value.config, oauth };
        const updated = await this.websiteRepository.updateByParams({ id: siteId, config });
        return updated.ok ? Result.ok(oauth) : Result.err(updated.error);
    }

    /** 把 OAuth 鉴权的站点包成 OAuth 流程宿主：给地址、当前授权状态和写回状态的办法。 */
    async oauthHost(siteId: string): Promise<Result<OAuthHost, AppError>> {
        const found = await this.websiteRepository.queryById(siteId);
        if (!found.ok) {
            return Result.err(found.error);
        }
        const site = found.value;
        if (site == null) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `网站站点未配置: ${siteId}` }));
        }
        if (site.authType !== "oauth") {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `网站站点 ${siteId} 未配置 OAuth 鉴权` }));
        }
        return Result.ok({
            url: site.request.url,
            state: site.config.oauth ?? {},
            save: (fields) => this.saveOAuth(siteId, fields),
        });
    }
}
