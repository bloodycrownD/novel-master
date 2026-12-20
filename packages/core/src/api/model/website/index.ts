/**
 * website 域数据契约出口（`@novel-master/core/model/website`）：站点模型、
 * DTO、请求模板、出厂定义与密钥引用；服务操作走 `@novel-master/core/service/website`。
 *
 * @module api/model/website
 */

export { WEBSITE_TOOL_NAME, DUCKDUCKGO_SITE_ID, WEBSITE_ID_PATTERN, WebsiteSite } from "./website-site.js";
export { WebsiteSecretRefs } from "./website-secret-refs.js";
export type { WebsiteRequest, CurlCommandDraft } from "./website-request.js";
export type { WebsiteAuthType, WebsiteConfig, WebsiteQueryParams, WebsiteChanges, WebsiteDeleteParams } from "./website-site.js";
export { WebsiteSiteDto } from "./website-site.dto.js";
export { WEBSITE_PRESET_SITES } from "./website-preset-sites.js";
export type { WebsitePresetSite } from "./website-preset-sites.js";
