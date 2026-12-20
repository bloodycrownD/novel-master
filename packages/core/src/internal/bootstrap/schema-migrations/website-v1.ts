/**
 * `website-v1`：新建 `web_site` 表并把 7 个出厂站点种入空表。
 *
 * 表里已有行则跳过；不碰旧 search 域的 KKV 与密钥引用（旧数据原地留存、不读不删）。
 * 任何一步抛错随 bootstrap 事务整体回滚。
 *
 * @module bootstrap/schema-migrations/website-v1
 */

import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { WEBSITE_PRESET_SITES } from "@/api/model/website/website-preset-sites.js";
import { WebsiteSiteSql } from "@/internal/generated/sql/website/website_site.mapper.generated.js";
import type { SchemaMigration, SchemaMigrationHooks } from "./schema-migration.js";

const log = LogFactory.create("bootstrap.migration.website-v1");

export const WebsiteV1: SchemaMigration = {
    id: "website-v1",
    async up(tx: TdbcConnection, hooks?: SchemaMigrationHooks): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        const existing = await tdbcTemplate.query(WebsiteSiteSql.queryByParams, {});
        if (existing.length !== 0) {
            log.info("自检：web_site 已有行 → 跳过出厂站点种入");
            return;
        }
        hooks?.onStep?.("1");
        const now = Date.now();
        for (const preset of WEBSITE_PRESET_SITES) {
            await tdbcTemplate.execute(WebsiteSiteSql.insert, {
                id: preset.id,
                displayName: preset.displayName,
                description: preset.description,
                enabled: 1,
                authType: preset.authType,
                configJson: JSON.stringify(preset.config ?? {}),
                requestJson: JSON.stringify(preset.request),
                createdAtMs: now,
                updatedAtMs: now,
            });
        }
        hooks?.onStep?.("2");
        log.info(`migration seeded ${WEBSITE_PRESET_SITES.length} website sites into web_site`);
    },
};
