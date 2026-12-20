/**
 * 网站站点的密钥引用命名契约：`website/{id}/apiKey`。
 *
 * @module api/model/website/website-secret-refs
 */

export const WebsiteSecretRefs = {
    apiKey: (siteId: string): string => `website/${siteId}/apiKey`,
} as const;
