/**
 * 声明式 legacy 列对齐清单（仅 ADD COLUMN）。
 *
 * @module bootstrap/schema-align/schema-column-alignments
 */

import { LogFactory } from "@/api/common/log/log-factory.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { BootstrapProbeSql } from "@/internal/generated/migration/bootstrap_probe.mapper.generated.js";
import type { TdbcConnection } from "@/api/driver/tdbc.js";

const log = LogFactory.create("bootstrap.schema-align");

/** 老库升版补列后的幂等建索引（与 novel-master-bootstrap.ts 的启动通道同文：共享常量会造
 * 装配循环 import，各留一份；DDL 通道豁免 mapper 的既有形态，migration-ddl.ts 同款）。 */
const CREATE_CHAT_SESSION_PARENT_INDEX_SQL = "CREATE INDEX IF NOT EXISTS idx_chat_session_parent ON chat_session(parent_session_id)";

/**
 * 单表缺列补齐声明（仅 ADD COLUMN）。
 *
 * nm-style: keep-public — 导出常量的声明类型，撤导出会触发声明发射对私有类型的引用错误。
 */
export type SchemaColumnAlignment = {
    readonly table: string;
    readonly column: string;
    readonly addColumnSql: string;
    /** ADD 列后可选一次性回填（如 head_version ← version）。 */
    readonly afterAdd?: (tx: TdbcConnection) => Promise<void>;
};

/** 当前版本运行必需的 legacy 列清单（顺序无关，逐项幂等）。 */
export const SCHEMA_COLUMN_ALIGNMENTS: readonly SchemaColumnAlignment[] = [
    {
        table: "chat_session",
        column: "composer_draft_json",
        addColumnSql: "ALTER TABLE chat_session ADD COLUMN composer_draft_json TEXT NULL",
    },
    {
        table: "chat_session",
        column: "agent_config_json",
        addColumnSql: "ALTER TABLE chat_session ADD COLUMN agent_config_json TEXT NULL",
    },
    {
        table: "chat_session",
        column: "parent_session_id",
        addColumnSql: "ALTER TABLE chat_session ADD COLUMN parent_session_id TEXT NULL",
        afterAdd: async (tx) => {
            // 老库升版补列后建索引（新库由 bootstrap 末尾的幂等步骤建）。
            await new TdbcTemplate(tx).execute(CREATE_CHAT_SESSION_PARENT_INDEX_SQL, {});
        },
    },
    {
        table: "chat_message",
        column: "hidden",
        addColumnSql: "ALTER TABLE chat_message ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0",
    },
    {
        table: "chat_message",
        column: "attachments_json",
        addColumnSql: "ALTER TABLE chat_message ADD COLUMN attachments_json TEXT NULL",
    },
    {
        table: "chat_message",
        column: "provider_id",
        addColumnSql: "ALTER TABLE chat_message ADD COLUMN provider_id TEXT NULL",
    },
    {
        table: "chat_message",
        column: "prompt_tokens",
        addColumnSql: "ALTER TABLE chat_message ADD COLUMN prompt_tokens INTEGER",
    },
    {
        table: "chat_message",
        column: "completion_tokens",
        addColumnSql: "ALTER TABLE chat_message ADD COLUMN completion_tokens INTEGER",
    },
    {
        table: "chat_message",
        column: "total_tokens",
        addColumnSql: "ALTER TABLE chat_message ADD COLUMN total_tokens INTEGER",
    },
    {
        table: "chat_message",
        column: "cache_read_tokens",
        addColumnSql: "ALTER TABLE chat_message ADD COLUMN cache_read_tokens INTEGER NULL",
    },
    {
        table: "chat_message",
        column: "cache_creation_tokens",
        addColumnSql: "ALTER TABLE chat_message ADD COLUMN cache_creation_tokens INTEGER NULL",
    },
    {
        table: "chat_message",
        column: "model_name",
        addColumnSql: "ALTER TABLE chat_message ADD COLUMN model_name TEXT NULL",
    },
    {
        table: "chat_message",
        column: "first_token_ms",
        addColumnSql: "ALTER TABLE chat_message ADD COLUMN first_token_ms INTEGER NULL",
    },
    {
        table: "chat_message",
        column: "duration_ms",
        addColumnSql: "ALTER TABLE chat_message ADD COLUMN duration_ms INTEGER NULL",
    },
    // vfs_entry.rule_json：工作区规则并进条目行。老库补列后把两张旧规则表回填进来（旧表先留着，
    // 规则管理器改完读新列之后再删）；只回填条目存在且种类相符的行，孤儿规则丢弃并计数记日志。
    {
        table: "vfs_entry",
        column: "rule_json",
        addColumnSql: "ALTER TABLE vfs_entry ADD COLUMN rule_json TEXT NULL",
        afterAdd: async (tx) => {
            const tdbcTemplate = new TdbcTemplate(tx);
            await tdbcTemplate.execute(BootstrapProbeSql.alignVfsEntryRuleJsonFromDirRule, {});
            await tdbcTemplate.execute(BootstrapProbeSql.alignVfsEntryRuleJsonFromFileRule, {});
            const count = async (sql: string) => Number((await tdbcTemplate.query<{ cnt: number }>(sql, {}))[0]?.cnt ?? 0);
            log.warn(`vfs_entry.rule_json 回填：旧目录规则 ${await count(BootstrapProbeSql.countDirRuleRows)} 条、旧文件规则 ${await count(BootstrapProbeSql.countFileRuleRows)} 条，条目行上写入 ${await count(BootstrapProbeSql.countVfsEntryRuleJsonRows)} 条`);
        },
    },
    {
        table: "chat_project",
        column: "agent_config_json",
        addColumnSql: "ALTER TABLE chat_project ADD COLUMN agent_config_json TEXT NULL",
    },
    {
        table: "chat_project",
        column: "deleted_at_ms",
        addColumnSql: "ALTER TABLE chat_project ADD COLUMN deleted_at_ms INTEGER NULL",
    },
    // chat_session 软删除 + 异步复制四列（写法对齐 chat_project.deleted_at_ms 先例；
    // copy_status 取值由 TS 类型约束，不加 CHECK）。
    {
        table: "chat_session",
        column: "deleted_at_ms",
        addColumnSql: "ALTER TABLE chat_session ADD COLUMN deleted_at_ms INTEGER NULL",
    },
    {
        table: "chat_session",
        column: "copy_status",
        addColumnSql: "ALTER TABLE chat_session ADD COLUMN copy_status TEXT NULL",
    },
    {
        table: "chat_session",
        column: "copy_source_session_id",
        addColumnSql: "ALTER TABLE chat_session ADD COLUMN copy_source_session_id TEXT NULL",
    },
    {
        table: "chat_session",
        column: "copy_source_seq",
        addColumnSql: "ALTER TABLE chat_session ADD COLUMN copy_source_seq INTEGER NULL",
    },
    {
        table: "vfs_entry",
        column: "entry_kind",
        addColumnSql: "ALTER TABLE vfs_entry ADD COLUMN entry_kind TEXT NOT NULL DEFAULT 'file'",
    },
    {
        table: "vfs_entry",
        column: "head_version",
        addColumnSql: "ALTER TABLE vfs_entry ADD COLUMN head_version INTEGER NOT NULL DEFAULT 1",
        afterAdd: async (tx) => {
            await new TdbcTemplate(tx).execute(BootstrapProbeSql.alignVfsEntryHeadVersion, {});
        },
    },
    {
        table: "llm_provider",
        column: "body_params_json",
        addColumnSql: "ALTER TABLE llm_provider ADD COLUMN body_params_json TEXT NOT NULL DEFAULT '{}'",
    },
    // llm_saved_model.enabled：模型启用/关闭开关。纯加列 +
    // DEFAULT 1，存量行语义自动正确（全部启用），无回填；老库靠 bump 走慢路径补列。
    {
        table: "llm_saved_model",
        column: "enabled",
        addColumnSql: "ALTER TABLE llm_saved_model ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1))",
    },
    // session_run_state token 加列（指标条 token 化）。
    // 旧库 align 后新列取缺省（0 / 'heuristic'），水合按 0 t 起算兜底。
    {
        table: "session_run_state",
        column: "completion_tokens",
        addColumnSql: "ALTER TABLE session_run_state ADD COLUMN completion_tokens INTEGER NOT NULL DEFAULT 0",
    },
    {
        table: "session_run_state",
        column: "token_source",
        addColumnSql: "ALTER TABLE session_run_state ADD COLUMN token_source TEXT NOT NULL DEFAULT 'heuristic'",
    },
    // vfs_content_blob.ref_count：双保险。旧 migration 已先补列，
    // 此条目防「旧库跳过 migration 直进 align」的边角场景（理论上不会发生，但成本低）。
    {
        table: "vfs_content_blob",
        column: "ref_count",
        addColumnSql: "ALTER TABLE vfs_content_blob ADD COLUMN ref_count INTEGER NOT NULL DEFAULT 0",
    },
    // 消息正文存储两列（明文为正形态）：老库靠 bump 走慢路径补列；新列全 NULL = 明文行的
    // 正常形态（存量压缩行已由后台任务搬回收敛，不再需要 align 回填）。
    {
        table: "chat_message",
        column: "content_encoding",
        addColumnSql: "ALTER TABLE chat_message ADD COLUMN content_encoding TEXT NULL CHECK (content_encoding IN ('zlib', 'zlib-b64'))",
    },
    {
        table: "chat_message",
        column: "content_blob",
        addColumnSql: "ALTER TABLE chat_message ADD COLUMN content_blob BLOB NULL",
    },
    {
        table: "smart_sort_rule",
        column: "builtin",
        addColumnSql: "ALTER TABLE smart_sort_rule ADD COLUMN builtin INTEGER NOT NULL DEFAULT 0 CHECK (builtin IN (0, 1))",
    },
];
