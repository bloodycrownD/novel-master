/**
 * 网站站点管理器（登记行 `websiteManager`）：站点行的读写与 DTO 组装、换编号事务与
 * 出厂模板恢复。密钥写 / 清由 `websiteApiKeyManager` 管，OAuth 宿主与授权状态由
 * `websiteOauthManager` 管。
 *
 * 站点配置 `config_json` 里的 `apiKeyRef` 与 `oauth` 只由那两个管理器改，普通改配置
 * 保留行上的旧值；删除站点时同一事务清掉密钥。
 *
 * @module domain/manager/website/website.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { WebsiteSecretRefs } from "@/api/model/website/website-secret-refs.js";
import { WEBSITE_PRESET_SITES } from "@/api/model/website/website-preset-sites.js";
import { WebsiteSite, type WebsiteAuthType, type WebsiteChanges, type WebsiteConfig, type WebsiteDeleteParams, type WebsiteQueryParams } from "@/api/model/website/website-site.js";
import { WebsiteSiteDto } from "@/api/model/website/website-site.dto.js";
import { WebsiteSiteValidator } from "@/internal/domain/component/website/website-site.validator.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/** 按鉴权方式只留匹配的凭证：`apiKeyRef` 只在 apiKey 下保留，`oauth` 只在 oauth 下保留；`apiKeyHeader` 始终保留。 */
function configForAuth(authType: WebsiteAuthType, base: WebsiteConfig): WebsiteConfig {
    return {
        ...(base.apiKeyHeader != null ? { apiKeyHeader: base.apiKeyHeader } : {}),
        ...(authType === "apiKey" && base.apiKeyRef != null ? { apiKeyRef: base.apiKeyRef } : {}),
        ...(authType === "oauth" && base.oauth != null ? { oauth: base.oauth } : {}),
    };
}

/** 鉴权方式从 API Key 切走时要删掉的密钥引用；不涉及切走返回 undefined。 */
function leavingApiKeyRef(currentAuth: WebsiteAuthType, nextAuth: WebsiteAuthType, config: WebsiteConfig): string | undefined {
    return currentAuth === "apiKey" && nextAuth !== "apiKey" ? config.apiKeyRef : undefined;
}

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

    /** 新建站点行：校验 → 落库（主键拦重复）；不带凭证，密钥与授权走各自流程。 */
    async insert(site: WebsiteSite): Promise<Result<void, AppError>> {
        const validated = WebsiteSiteValidator.validateSite(site);
        if (!validated.ok) {
            return Result.err(validated.error);
        }
        if (site.config.apiKeyRef != null || site.config.oauth != null) {
            return Result.err(new AppError("TOOL_WEBSITE_INVALID_ARGUMENT", { detail: "新建站点不能带密钥引用或 OAuth 状态：密钥走写密钥，授权走授权流程" }));
        }
        return this.websiteRepository.insert(site);
    }

    /**
     * 改一行：只改传了值的列；配置里能改的只有 API Key 请求头名，凭证只留与（原或新的）鉴权方式
     * 匹配的那份。切走 API Key 鉴权时同一事务删掉密钥；切走 OAuth 时同一行写掉授权状态。
     */
    async updateByParams(changes: WebsiteChanges): Promise<Result<number, AppError>> {
        const validated = WebsiteSiteValidator.validateChanges(changes);
        if (!validated.ok) {
            return Result.err(validated.error);
        }
        const touchesAuth = changes.config !== undefined || changes.authType !== undefined;
        // nm-style: keep-branch — 多步改行：不碰鉴权的单列更新直接落库，读行与切鉴权的逻辑放后面。
        if (!touchesAuth) {
            return this.websiteRepository.updateByParams(changes);
        }
        const existing = await this.websiteRepository.queryById(changes.id);
        if (!existing.ok) {
            return Result.err(existing.error);
        }
        const current = existing.value;
        // nm-style: keep-branch — 多步改行：行不存在时直接落库（影响 0 行），不改配置。
        if (current == null) {
            return this.websiteRepository.updateByParams(changes);
        }
        const nextAuth = changes.authType ?? current.authType;
        const base: WebsiteConfig = { ...current.config, ...(changes.config?.apiKeyHeader != null ? { apiKeyHeader: changes.config.apiKeyHeader } : {}) };
        const request = { ...changes, config: configForAuth(nextAuth, base) };
        const staleRef = leavingApiKeyRef(current.authType, nextAuth, current.config);
        // nm-style: keep-branch — 多步改行：不涉及切走 API Key 鉴权的直接落库，清密钥的事务放后面。
        if (staleRef == null) {
            return this.websiteRepository.updateByParams(request);
        }
        return this.transactional(async (self) => {
            const cleared = await self.secretManager.deleteByRefs([staleRef]);
            if (!cleared.ok) {
                return Result.err(cleared.error);
            }
            const updated = await self.websiteRepository.updateByParams(request);
            return updated.ok ? Result.ok(updated.value) : Result.err(updated.error);
        });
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

    /** 换编号：同一事务搬 API Key 引用（API Key 鉴权才搬，换了鉴权方式则只清旧密钥）、改主键行并清旧引用；任何一步失败整体回滚。 */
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
                return Result.err(WebsiteSiteValidator.siteNotFound(oldId));
            }
            if (oldId === site.id) {
                const base: WebsiteConfig = { ...existing.config, ...(site.config.apiKeyHeader != null ? { apiKeyHeader: site.config.apiKeyHeader } : {}) };
                const config = configForAuth(site.authType, base);
                const staleRef = leavingApiKeyRef(existing.authType, site.authType, existing.config);
                if (staleRef != null) {
                    const cleared = await self.secretManager.deleteByRefs([staleRef]);
                    if (!cleared.ok) {
                        return Result.err(cleared.error);
                    }
                }
                const updated = await self.websiteRepository.updateByParams({
                    id: site.id,
                    displayName: site.displayName,
                    description: site.description,
                    enabled: site.enabled,
                    authType: site.authType,
                    config,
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
            const oldRef = existing.authType === "apiKey" ? existing.config.apiKeyRef : undefined;
            const newRef = WebsiteSecretRefs.apiKey(site.id);
            const keepsKey = oldRef != null && site.authType === "apiKey";
            let keyPlain: string | null = null;
            if (keepsKey) {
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
            const config = configForAuth(site.authType, { ...site.config, ...(keyPlain != null ? { apiKeyRef: newRef } : {}), ...(existing.config.oauth != null ? { oauth: existing.config.oauth } : {}) });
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

    /** 按出厂定义覆盖站点内容字段；编号不是出厂编号就报错。凭证只留与出厂鉴权方式匹配的那份，切走 API Key 时同事务清密钥。 */
    async restorePreset(siteId: string): Promise<Result<void, AppError>> {
        const preset = WEBSITE_PRESET_SITES.find((entry) => entry.id === siteId);
        // nm-style: keep-branch — 入参不合法提前返回，读行与覆盖放后面。
        if (preset == null) {
            return Result.err(new AppError("TOOL_WEBSITE_INVALID_ARGUMENT", { descriptor: { key: "error.tool.website_preset_not_found", params: { site: siteId } } }));
        }
        return this.transactional(async (self) => {
            const found = await self.websiteRepository.queryById(siteId);
            if (!found.ok) {
                return Result.err(found.error);
            }
            if (found.value == null) {
                return Result.err(WebsiteSiteValidator.siteNotFound(siteId));
            }
            const base: WebsiteConfig = { ...found.value.config, apiKeyHeader: preset.config?.apiKeyHeader };
            const staleRef = leavingApiKeyRef(found.value.authType, preset.authType, found.value.config);
            if (staleRef != null) {
                const cleared = await self.secretManager.deleteByRefs([staleRef]);
                if (!cleared.ok) {
                    return Result.err(cleared.error);
                }
            }
            const updated = await self.websiteRepository.updateByParams({
                id: siteId,
                displayName: preset.displayName,
                description: preset.description,
                authType: preset.authType,
                config: configForAuth(preset.authType, base),
                request: preset.request,
                updatedAtMs: Date.now(),
            });
            return updated.ok ? Result.ok(undefined) : Result.err(updated.error);
        });
    }


}
