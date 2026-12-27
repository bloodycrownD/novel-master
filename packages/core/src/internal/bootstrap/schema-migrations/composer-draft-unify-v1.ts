/**
 * `composer-draft-unify-v1`：输入框状态统一——草稿从 `chat_session.composer_draft_json`
 * 列搬进 session kkv（composer 域 `draft` 键），批注补成空数组，删旧列；
 * 顺手清掉 `user_vfs_pending` 死域残留（无写方，随本次退役）。
 *
 * 步骤：清死域残留（幂等，无论旧列在不在都清）→ 探测 `chat_session` 列，旧列不存在
 *（新库 / 已迁移库）直接返回 → 逐行把旧草稿 JSON 解析进 kkv → 删列。全部在同一
 * bootstrap 事务内，失败整体回滚；迁移可重复执行（二次 init 不报错）。
 * 内存里的批注没有可迁的：升级后第一次打开会话批注为空，与重启一次一致。
 *
 * @module bootstrap/schema-migrations/composer-draft-unify-v1
 */

import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { ComposerDraftSchema } from "@/api/model/chat/composer-draft.schema.js";
import { BootstrapProbeSql } from "@/internal/generated/migration/bootstrap_probe.mapper.generated.js";
import { ComposerDraftUnifyV1Sql } from "@/internal/generated/migration/composer_draft_unify_v1.mapper.generated.js";
import { SessionKkvSql } from "@/internal/generated/sql/session-kkv/session_kkv.mapper.generated.js";
import type { SchemaMigration } from "./schema-migration.js";

const log = LogFactory.create("bootstrap.migrations.composer-draft-unify-v1");

/** composer 域与 draft 键：迁移写入目标（与 ComposerDraftRepository 的私有常量同值）。 */
const SESSION_KKV_DOMAIN_COMPOSER = "composer" as const;
const COMPOSER_DRAFT_KEY = "draft" as const;

/** DDL 通道豁免 mapper 的先例（migration-ddl.ts）：ALTER/DROP 语句不进 mapper xml。 */
const DROP_COMPOSER_DRAFT_COLUMN_SQL = "ALTER TABLE chat_session DROP COLUMN composer_draft_json";

export const ComposerDraftUnifyV1: SchemaMigration = {
    id: "composer-draft-unify-v1",
    async up(tx: TdbcConnection): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        // 清死域残留先行：旧列在不在都清一次（幂等），不依赖后面的探测分支。
        await tdbcTemplate.execute(ComposerDraftUnifyV1Sql.deleteUserVfsPending, {});
        const columns = new Set((await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeChatSessionColumns, {})).map((column) => String(column.name)));
        if (!columns.has("composer_draft_json")) {
            return;
        }
        const rows = await tdbcTemplate.query<{ id: string; composer_draft_json: string }>(ComposerDraftUnifyV1Sql.listComposerDraftRows, {});
        for (const row of rows) {
            // 旧 JSON 没有 annotates（旧写方从不写批注）；parseJson 缺省补 []，这里按规格
            // 再显式置 [] 迫使补齐，serialize 为 null 的行（全空草稿）跳过。
            const parsed = ComposerDraftSchema.parseJson(String(row.composer_draft_json));
            const json = ComposerDraftSchema.serializeJson({ ...parsed, annotates: [] });
            if (json == null) {
                continue;
            }
            await tdbcTemplate.execute(SessionKkvSql.upsert, { sessionId: String(row.id), domain: SESSION_KKV_DOMAIN_COMPOSER, key: COMPOSER_DRAFT_KEY, value: json });
        }
        await tdbcTemplate.execute(DROP_COMPOSER_DRAFT_COLUMN_SQL, {});
        log.warn(`composer-draft-unify-v1：${rows.length} 行旧草稿搬进 session kkv（composer/draft），user_vfs_pending 残留已清，composer_draft_json 列已删除`);
    },
};
