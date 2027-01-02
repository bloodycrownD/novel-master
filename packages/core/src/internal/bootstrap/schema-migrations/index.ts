/**
 * Schema migration 注册表与 runner。
 *
 * @module bootstrap/schema-migrations
 */

import { assert } from "@/api/common/util/assert.js";
import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import type { SchemaMigration, SchemaMigrationHooks, SchemaMigrationSecrets } from "./schema-migration.js";
import { SchemaMigrationsTable } from "./schema-migrations-table.js";
import { SecretV1 } from "./secret-v1.js";
import { ProviderDropSecretRefV1 } from "./provider-drop-secret-ref-v1.js";
import { ChatMessageDropLegacyColumnsV1 } from "./chat-message-drop-legacy-columns-v1.js";
import { ChatMessageContentBlocksV2 } from "./chat-message-content-blocks-v2.js";
import { ChatMessageAttachmentsPruneV1 } from "./chat-message-attachments-prune-v1.js";
import { ChatSessionDropCopyColumnsV1 } from "./chat-session-drop-copy-columns-v1.js";
import { ChatSessionSplitAgentModelV1 } from "./chat-session-split-agent-model-v1.js";
import { ChatProjectDropAgentConfigJsonV1 } from "./chat-project-drop-agent-config-json-v1.js";
import { ChatMessageCheckpointRecordHashV1 } from "./chat-message-checkpoint-record-hash-v1.js";
import { SkillRegisterV1 } from "./skill-register-v1.js";
import { SkillRegisterDropV1 } from "./skill-register-drop-v1.js";
import { McpV1 } from "./mcp-v1.js";
import { WebsiteV1 } from "./website-v1.js";
import { VfsUnifiedPathV1 } from "./vfs-unified-path-v1/index.js";
import { VfsRevisionPathVersionV1 } from "./vfs-revision-path-version-v1.js";
import { ChatMessageInheritCheckpointHashV1 } from "./chat-message-inherit-checkpoint-hash-v1.js";
import { CheckpointRecordSnapshotVersionV1 } from "./checkpoint-record-snapshot-version-v1.js";
import { CheckpointRecordRetireV1 } from "./checkpoint-record-retire-v1.js";
import { SmartSortRuleAutoincrementV1 } from "./smart-sort-rule-autoincrement-v1.js";
import { ComposerDraftUnifyV1 } from "./composer-draft-unify-v1.js";
import { SavedModelSettingsFlattenV1 } from "./saved-model-settings-flatten-v1.js";
import { SessionRunStateFoldV1 } from "./session-run-state-fold-v1.js";
import { SessionFinalRateFoldV1 } from "./session-final-rate-fold-v1.js";
import { SessionDropRunStateV1 } from "./session-drop-run-state-v1.js";

const log = LogFactory.create("bootstrap.migrations");

/**
 * 已并入 canonical DDL、align、运行期维护或不再需要的 18 条 migration
 * （源文件已删除、不在 runner 阵列登记）：saved-model-identity-v1、provider-identity-v1、
 * drop-chat-session-user-vfs-pending-v1、rename-worktree-tables-to-workplace-v1、
 * vfs-content-blob-zlib-v1、vfs-revision-ref-count-v1、vfs-entry-id-redesign-v1、
 * session-agent-config-v2、project-agent-config-cleanup-v1、orphan-revision-gc-v1、
 * table-constraints-v1b（约束形态已是 canonical DDL，legacy 探针见
 * NovelMasterBootstrap.assertMinimumBaseline）、usage-cache-model-backfill-v1
 * （数据回填迁移，无 schema 形态可探，老库识别依赖既有 legacy 探针）、
 * retire-pref-session-fs-version-check-v1（一次性清理存量偏好死键）、
 * workplace-dir-rule-smart-field-v1（sort_field CHECK 扩 'smart'，
 * 约束形态已逐字固化在 canonical DDL）、rename-smart-sort-rule-example-v1
 * （smart_sort_rule 的 example 列改名）、add-smart-sort-capture-kind-v1
 * （smart_sort_rule 加 capture_kind 列）、add-mcp-file-path-snapshot-v1
 * （message_checkpoint_file 加 path 快照列）、dedup-file-cache-storage-v1
 * （清空 file_cache 存量行的数据迁移，只进基线清单、无 schema 形态可探）。
 *
 * 更早版本的库由 {@link assertMinimumBaseline}（novel-master-bootstrap）fail-fast 拦截。
 */

/**
 * 有序 migration 列表（数组序 = 执行序：老库先走统一路径迁移的负清单改写、再搬行；
 * vfs-revision-path-version-v1 必须排在 vfs-unified-path-v1 之后 —— 老库先由统一路径迁移
 * 重建成 (version) 单主键形态，再由本迁移重建成 (path, version) 复合主键形态）。
 *
 * 注：退役只针对本目录的 schema migration 注册表；
 * `infra/db-maintenance/` 下的后台维护任务各有独立生命周期条款。
 */
export const SCHEMA_MIGRATIONS: readonly SchemaMigration[] = [VfsUnifiedPathV1, VfsRevisionPathVersionV1, ChatMessageCheckpointRecordHashV1, SkillRegisterV1, SecretV1, ProviderDropSecretRefV1, McpV1, WebsiteV1, SmartSortRuleAutoincrementV1, SkillRegisterDropV1, ChatMessageContentBlocksV2, ChatMessageDropLegacyColumnsV1, ChatMessageAttachmentsPruneV1, ChatSessionDropCopyColumnsV1, ChatSessionSplitAgentModelV1, ChatProjectDropAgentConfigJsonV1, ChatMessageInheritCheckpointHashV1, CheckpointRecordSnapshotVersionV1, CheckpointRecordRetireV1, ComposerDraftUnifyV1, SavedModelSettingsFlattenV1, SessionRunStateFoldV1, SessionFinalRateFoldV1, SessionDropRunStateV1];

/**
 * schema migration runner 操作族。
 */
export const SchemaMigrations = {
    /**
   * 执行 pending schema migration。
   *
   * 须在 bootstrap 事务内、DDL 之后、SchemaColumnAlign.align 之前调用。
   */
    async runPending(tx: TdbcConnection, hooks?: SchemaMigrationHooks, secrets?: SchemaMigrationSecrets): Promise<void> {
        await SchemaMigrationsTable.ensure(tx);
        const applied = await SchemaMigrationsTable.listAppliedIds(tx);

        const seen = new Set<string>();
        for (const migration of SCHEMA_MIGRATIONS) {
            assert(!seen.has(migration.id), `重复的 schema migration id: ${migration.id}`);
            seen.add(migration.id);

            if (applied.has(migration.id)) {
                continue;
            }

            log.error(`migration run: ${migration.id}`);
            await migration.up(tx, hooks, secrets);
            await SchemaMigrationsTable.markApplied(tx, migration.id, Date.now());
            applied.add(migration.id);
            log.error(`migration applied: ${migration.id}`);
        }
    },
} as const;

export type { SchemaMigration, SchemaMigrationHooks, SchemaMigrationSecrets } from "./schema-migration.js";
export { SchemaMigrationsTable } from "./schema-migrations-table.js";
