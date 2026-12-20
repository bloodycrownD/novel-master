/**
 * 网站站点设置页共用元数据：新建哨兵值与鉴权方式 → 文案 key 映射。
 */
import type { WebsiteAuthType } from "@shared/ipc-types";
import type { SettingsMessageKey } from "@shared/logic/settings-i18n";

/** 新建站点的 Detail 页复用 `websiteSiteDetail` viewId 时使用的哨兵值。 */
export const NEW_WEBSITE_SITE_SENTINEL = "__new-website-site__";

/** 鉴权方式 → settings 文案 key（列表行与详情页下拉共用）。 */
export const WEBSITE_AUTH_TYPE_LABEL_KEYS = {
    none: "settings.website.detail.auth_none",
    apiKey: "settings.website.detail.auth_api_key",
    oauth: "settings.website.detail.auth_oauth",
} as const satisfies Record<WebsiteAuthType, SettingsMessageKey>;
