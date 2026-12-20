/**
 * `web_site` 表的读写端口。
 *
 * @module domain/repository/website/port/website-site.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { WebsiteChanges, WebsiteDeleteParams, WebsiteQueryParams, WebsiteSite } from "@/api/model/website/website-site.js";

/** 网站站点仓储：按条件读写站点行。 */
export interface WebsiteSitePort {
    queryByParams(params: WebsiteQueryParams): Promise<Result<WebsiteSite[], AppError>>;
    queryById(id: string): Promise<Result<WebsiteSite | null, AppError>>;
    insert(site: WebsiteSite): Promise<Result<void, AppError>>;
    updateByParams(changes: WebsiteChanges): Promise<Result<number, AppError>>;
    deleteByParams(params: WebsiteDeleteParams): Promise<Result<number, AppError>>;
}
