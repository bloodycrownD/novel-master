/**
 * SQLite `web_site` repository。
 *
 * @module domain/repository/website/impl/website-site.repository
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Json } from "@/api/common/util/json.js";
import { WebsiteSite } from "@/api/model/website/website-site.js";
import type { WebsiteChanges, WebsiteDeleteParams, WebsiteQueryParams } from "@/api/model/website/website-site.js";
import type { WebsiteAuthType } from "@/api/model/website/website-site.js";
import type { WebsiteRequest } from "@/api/model/website/website-request.js";
import type { WebsiteConfig } from "@/api/model/website/website-site.js";
import { WebsiteSiteSql } from "@/internal/generated/sql/website/website_site.mapper.generated.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { WebsiteSitePort } from "../port/website-site.port.js";

/** TDBC-backed `web_site` repository. */
export class WebsiteSiteRepository extends BaseRepository implements WebsiteSitePort {
    async queryByParams(params: WebsiteQueryParams): Promise<Result<WebsiteSite[], AppError>> {
        if (params.ids?.length !== 0) {
            const rows = await this.tdbcTemplate.query(WebsiteSiteSql.queryByParams, {
                ids: params.ids,
                enabled: params.enabled === undefined ? undefined : Number(params.enabled),
            });
            const sites: WebsiteSite[] = [];
            for (const row of rows) {
                const config = Json.parseText(String(row.config_json));
                const request = Json.parseText(String(row.request_json));
                if (!config.ok || !request.ok) {
                    return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `web_site ${String(row.id)} JSON 列损坏` }));
                }
                sites.push(
                    new WebsiteSite(
                        String(row.id),
                        String(row.display_name),
                        String(row.description),
                        Number(row.enabled) !== 0,
                        row.auth_type as WebsiteAuthType,
                        config.value as WebsiteConfig,
                        request.value as WebsiteRequest,
                        Number(row.created_at_ms),
                        Number(row.updated_at_ms),
                    ),
                );
            }
            return Result.ok(sites);
        }
        return Result.ok([]);
    }

    async queryById(id: string): Promise<Result<WebsiteSite | null, AppError>> {
        const rows = await this.queryByParams({ ids: [id] });
        if (!rows.ok) {
            return Result.err(rows.error);
        }
        return Result.ok(rows.value[0] ?? null);
    }

    async insert(site: WebsiteSite): Promise<Result<void, AppError>> {
        try {
            await this.tdbcTemplate.execute(WebsiteSiteSql.insert, {
                id: site.id,
                displayName: site.displayName,
                description: site.description,
                enabled: Number(site.enabled),
                authType: site.authType,
                configJson: JSON.stringify(site.config),
                requestJson: JSON.stringify(site.request),
                createdAtMs: site.createdAtMs,
                updatedAtMs: site.updatedAtMs,
            });
        } catch (error) {
            if (!(error instanceof Error && /UNIQUE constraint failed/i.test(error.message))) {
                return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error instanceof Error ? error.message : String(error) }, { cause: error }));
            }            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `网站站点 ID 已存在: ${site.id}` }));
        }
        return Result.ok(undefined);
    }

    async updateByParams(changes: WebsiteChanges): Promise<Result<number, AppError>> {
        try {
            const result = await this.tdbcTemplate.execute(WebsiteSiteSql.updateByParams, {
                id: changes.id,
                displayName: changes.displayName,
                description: changes.description,
                enabled: changes.enabled === undefined ? undefined : Number(changes.enabled),
                authType: changes.authType,
                configJson: changes.config === undefined ? undefined : JSON.stringify(changes.config),
                requestJson: changes.request === undefined ? undefined : JSON.stringify(changes.request),
                updatedAtMs: changes.updatedAtMs,
            });
            return Result.ok(result.changes);
        } catch (error) {
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: error instanceof Error ? error.message : String(error) }, { cause: error }));
        }
    }

    async deleteByParams(params: WebsiteDeleteParams): Promise<Result<number, AppError>> {
        const ids = params.ids?.length === 0 ? undefined : params.ids;
        if (params.id != null || ids != null) {
            const result = await this.tdbcTemplate.execute(WebsiteSiteSql.deleteByParams, { id: params.id, ids });
            return Result.ok(result.changes);
        }
        return params.ids != null ? Result.ok(0) : Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: "删除网站站点需要至少一个条件" }));
    }
}
