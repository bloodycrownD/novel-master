/**
 * Novel Master SQLite 聚合 schema 引导。
 *
 * 在单次事务内执行幂等 DDL（`CREATE IF NOT EXISTS`）、已登记 schema migration、
 * 声明式 legacy 列对齐与内置 provider 种子数据。不执行 DROP 列、KKV 搬迁、wire 迁移。
 *
 * 稳态冷启动：若 `PRAGMA user_version` ≥ {@link SCHEMA_BOOT_VERSION}，跳过 DDL 与
 * 列对齐，仅跑 pending migration 与 builtin seed，避免 RN 上数十次桥接往返。
 *
 * 最低支持版本：v1.5.23。低于此版本的极旧库需先升级到 v1.5.23，再升级到本版本——
 * {@link assertMinimumBaseline} 会在 migration runner 之前做 fail-fast 检查，
 * 防止跨大版本升级走样。
 *
 * @module bootstrap/novel-master-bootstrap
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { SqlTemplateParser } from "@/internal/infra/sql-template/index.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/template-helper.js";
import { BootstrapProbeSql } from "@/internal/generated/migration/bootstrap_probe.mapper.generated.js";
import { TdbcTransaction } from "@/internal/infra/tdbc/logic/transaction-helper.js";
import type { CoreMessageDescriptor } from "@/api/common/i18n/keys.js";
import { LogFactory } from "@/api/common/log/logger.js";
import {
    CHAT_SCHEMA_STATEMENTS,
    FILE_CACHE_SCHEMA_STATEMENTS,
    KKV_SCHEMA_STATEMENTS,
    MESSAGE_CHECKPOINT_SCHEMA_STATEMENTS,
    PROVIDER_SCHEMA_STATEMENTS,
    SESSION_KKV_SCHEMA_STATEMENTS,
    SESSION_RUN_STATE_SCHEMA_STATEMENTS,
    SKILLS_SCHEMA_STATEMENTS,
    SKSP_SCHEMA_STATEMENTS,
    SMART_SORT_RULE_SCHEMA_STATEMENTS,
    USAGE_RECORD_SCHEMA_STATEMENTS,
    VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    VFS_REVISION_SCHEMA_STATEMENTS,
    VFS_SCHEMA_STATEMENTS,
    WORKPLACE_SCHEMA_STATEMENTS,
} from "@/internal/generated/schema/schema.generated.js";
import { BuiltinProviders } from "./provider/seed-builtin-providers.js";
import { BuiltinSmartSortRules } from "./smart-sort-rule/builtin-smart-sort-rules.js";
import { BuiltinSkills } from "./skills/seed-builtin-skills.js";
import { BuiltinGeneralAgent } from "./agent/seed-general-agent.js";
// bootstrap 是核心层的组装根：内置维护任务在下方启动维护段就地显式装配（先查
// registeredIds 再逐个 register，重复启动幂等），不用 import 副作用；维护任务依赖链上
// 的模块一律直引 maintenance-registry.js，避免组装层反向卷入循环 import。
import { Maintenance } from "@/internal/domain/manager/maintenance/index.js";
import { BlobGcTask } from "@/internal/domain/manager/maintenance/blob-gc.manager.js";
import { CheckpointBackfillTask } from "@/internal/domain/manager/maintenance/checkpoint-backfill.manager.js";
import { CheckpointRecordGcTask } from "@/internal/domain/manager/maintenance/checkpoint-record-gc.manager.js";
import { FileCacheGcTask } from "@/internal/domain/manager/maintenance/file-cache-gc.manager.js";
import { PurgeDeletedTask } from "@/internal/domain/manager/maintenance/purge-deleted.manager.js";
import { createVersionCleanupTask } from "@/internal/domain/manager/maintenance/version-cleanup.manager.js";
import { createPersistentPreferencesManager } from "@/internal/bootstrap/create-persistent-preferences-manager.js";
import { PREF_KEY_VFS_VERSION_RETENTION_LIMIT, VfsVersionRetention } from "@/api/model/persistent-preferences/preference-keys.js";
import { SchemaColumnAlign } from "./schema-align/align-schema-columns.js";
import { SchemaMigrations, SchemaMigrationsTable } from "./schema-migrations/index.js";
import type { SchemaMigrationHooks } from "./schema-migrations/schema-migration.types.js";
import { decodedContentCache } from "@/internal/infra/content-cache/logic/decoded-content-cache.js";

const log = LogFactory.create("bootstrap");

/**
 * 稳态 DDL + 列对齐合同版本。
 *
 * 变更 {@link NOVEL_MASTER_SCHEMA_STATEMENTS} 或 `SCHEMA_COLUMN_ALIGNMENTS` 时必须 +1，
 * 否则已升版库会走快路径而漏建表/漏补列。新增 schema migration 不必改此值
 * （快路径仍会执行 pending migration）。
 *
 * v7：v6 版本号曾在两条分支各自使用（main 侧 v1.4.29 与 skills 分支各自 +1），
 * 导致被 main v6 迁移过的库缺 skill_disabled_rule 表。 v7 强制重跑全量幂等 DDL
 * 补齐（CREATE TABLE IF NOT EXISTS，已存在的表不受影响）。
 *
 * v8：chat_message 新增 cache_read_tokens / cache_creation_tokens / model_name
 * 三列与 idx_chat_message_created_at 索引。老库（v7）靠本轮 bump 走慢路径，
 * 由 DDL 建索引 + ALIGN 补列；新列的存量回填由 usage-cache-model-backfill-v1
 * migration 承担（见 schema-migrations 目录）。
 * v9：chat_message 新增 first_token_ms / duration_ms 两列（TTFT/速率统计）。
 * 老库（v8）靠本轮 bump 走慢路径，由 ALIGN 补列；两列仅新消息写入，
 * 无存量回填。token-usage-stats-enhance 迭代曾遗漏此 bump，导致存量库
 * 走快路径永远不补列（真机实测 no such column: first_token_ms）。
 * v10：chat_message 新增 provider_id 列（provider×model 维度统计，写入时
 * 快照 savedModel.providerId）。老库（v9）靠本轮 bump 走慢路径由 ALIGN
 * 补列；无存量回填（历史行 NULL 归「其他」桶）。曾再犯 v9 同款遗漏，
 * 真机实测 no such column: provider_id。
 * v11：移除正则系统——statements 删去 regex_group/regex_rule 建表并加入
 * DROP TABLE IF EXISTS 幂等清理两表。老库（v10）靠本轮 bump 走慢路径
 * 执行 DROP；全新库建表语句已不存在；恢复旧备份（user_version 回退）
 * 同样走慢路径再次清理。KKV currentRegexGroupId 残留键随方法删除后
 * 无人读写，无害保留。
 * v12：llm_provider 新增 body_params_json 列（服务商「自定义参数」，
 * 原样合并进请求体顶层）。老库（v11）靠本轮 bump 走慢路径由 ALIGN
 * 补列；DEFAULT '{}' 无存量回填。seed 内置行的 INSERT 显式列清单，
 * 新列走 DEFAULT。
 * v13：workplace_dir_rule.sort_field CHECK 扩枚举 'smart'（文件名智能排序）
 * + 新表 smart_sort_rule（规则管理）与内置规则 seed。老库（v12）靠本轮
 * bump 走慢路径：新表由 DDL 建出；但 CHECK 变更对已存在的表不生效，
 * 由 workplace-dir-rule-smart-field-v1 migration rebuild 承担（存量行
 * 原样搬运；该迁移已于第五轮退役，约束形态已逐字固化进 canonical DDL，
 * 见 BASELINE_MIGRATION_IDS）。本条在分支内原编号 v11；merge origin/main
 * （已发布 v11/v12）
 * 时顺延为 v13，保证走过 v1.5.16（user_version=12）的存量库走慢路径。
 * v14：新增 session_run_state 表（会话流式单元的 run 状态持久层：
 * status/partial 快照/metrics，session_id 主键单行）。本条在分支内原
 * 编号 v13，与 main 的 v13（smart-sort）撞号；merge main 后顺延为 v14，
 * 保证走过 main v13（user_version=13，v1.5.16+）的存量库走慢路径由
 * DDL 建表；全新库直接建表；无存量回填。
 * v15：新增 session_file_cache_blob / session_file_cache_entry 两表与
 * idx_session_file_cache_hash 索引（storage-cache-dedup-and-cleanup：
 * 提示词文件缓存按内容哈希全库单份存储，会话侧只存轻量引用）。老库
 * （v14）靠本轮 bump 走慢路径由 DDL 建出两表与索引；全新库直接建表。
 * 存量 file_cache 缓存行不搬运——由 dedup-file-cache-storage-v1
 * migration 在同一 bootstrap 事务内清空（清空重填口径：file_cache 可
 * 再生，各会话下次组装提示词时按新结构重填，重填即天然去重；该迁移已于
 * 第五轮退役，见 BASELINE_MIGRATION_IDS）；旧表
 * session_kkv_entry 不加列不改列。
 * v16：session_run_state 新增 completion_tokens / token_source 两列
 * （stream-metrics-tokens：指标条 token 化，usage 优先 / heuristic 兜底）。
 * 老库（v15）靠本轮 bump 走慢路径由 ALIGN 补列，新列取缺省
 * （0 / 'heuristic'），水合按 0 t 起算兜底，无存量回填。
 * v17：chat_message 新增 content_encoding / content_blob 两列（消息正文
 * zlib 压缩存储，message-content-compression）。老库（v16）靠本轮 bump
 * 走慢路径由 ALIGN 补列；两列全 NULL = legacy 明文行合法形态。存量明文
 * 不在 bootstrap 里搬运（空占位 migration 禁令），该迭代的后台谓词驱动
 * 任务已于 message-plaintext 迭代整文件删除。
 * 明文化决策（2026-09-30 拍板）：明文为正形态，写侧直写 content_json、
 * 两列恒 NULL；存量压缩行由后台反向解压任务过渡期搬回明文。V1' 退役
 * （v1.5.40 同批）：反向搬运已在真实用户库实测收敛
 * （content_blob IS NOT NULL 计数归零、KKV decompressDone 已置），
 * readRowContent / usage-stats / repair 全表扫的双形态读与解压任务本体
 * 一并收口为单形态明文读；入口探测的部分索引 idx_chat_message_pending_blob
 * 随之删除。两列保留不删（SCHEMA_BOOT_VERSION 保持 19）。
 * 注：该迭代在分支内原编号 v16，与 main 的 v16（stream-metrics-tokens）
 * 撞号；并入集成分支时以现值 16 + 1 顺延为 v17（bump 纪律是「DDL/ALIGN
 * 变更必须 +1」本身而非具体号——与并行迭代撞号时以主干现值为准递增顺延，
 * v9/v10 真机事故的同款纪律）。
 * v18（**已撤回，未发布**）：曾为用量详情弹窗加 chat_message.tool_use_count
 * 列（写入时维护 + SUM 读 + 后台回填），同日用户拍板改为「会话 KKV 缓存
 * + 实时算兜底」并移除累计输入输出——DDL/ALIGN 全撤、版本回到 17。该列
 * 只在 feature 分支的测试机库上残留（user_version 已升 18、列与回填标记
 * 为无害孤儿，无任何读写方），正式库从未有过此形态，无需清理动作。
 * v18（vfs-content-pack 迭代启用，已随 v1.5.30 发布）：新增 vfs_content_pack /
 * vfs_content_pack_member 两表与 idx_vfs_content_pack_member_pack 索引
 * （binary-blob-and-vfs-pack Part B：VFS 非 head 历史版本混合打包——小组
 * zlib-concat-v1 / 大组 fossil-chain-v1，member 按 content_hash 寻址进包）。
 * 老库（v17）靠 bump 走慢路径由 DDL 建出两表与索引；全新库直接建表；无存量
 * 回填（历史 blob 行由后台打包任务跨启动续跑搬运）。**已因上一轮撤回 v18 落到
 * user_version = 18 的测试机库走快路径时，两张表由事务外无条件段幂等补建**
 * （pbm-7 方案 A，荣耀真机实锤该形态后落地）。
 * v18 同轮追加：`idx_vfs_entry_content_hash`（打包候选谓词的 head 引用
 * 反查用；真库形态谓词 126–141ms → 67–76ms）。
 * v19（repo-mega-cr CS-07/CR-F06，分支内原编号 v18——与主干 vfs-pack v18
 * 撞号，按「并行迭代以主干现值为准顺延」纪律取 19）：blob 归零触发器改名
 * `..._v2` 并在守卫子查询里校验 hash 无其他引用，canonical DDL 同步
 * `DROP TRIGGER IF EXISTS <旧名>`——删共享 hash 的 revision 不再把别的
 * entry 的 blob 删掉（触发器缺守卫的 P0 修复）；守卫子查询复用 v18 的
 * idx_vfs_entry_content_hash 部分索引（免每删一条 revision 全表扫
 * vfs_entry）。bump 19 同时救回「曾被撤回 v18 写到 user_version = 18 的
 * 开发库」——这批库在 18 >= 18 快路径下旧名无守卫触发器永远不会被 DROP，
 * bump 后重新落慢路径一并收口。
 * v20：新增 usage_record 表与两条索引（独立用量账本，按请求粒度，账本与
 * 内容分离——删除会话/消息/回滚截尾都不删本表行，统计不再随内容消失）。
 * 老库（v19）靠本轮 bump 走慢路径由 DDL 建表建索引；全新库直接建表；
 * **无存量回填**（用户拍板：空表直接上，统计数字自本表上线起算）。
 * v21：chat_project 新增 deleted_at_ms 列（项目软删除标记：NULL = 在用，
 * 非 NULL = 已删待后台清理）。老库（v20）靠本轮 bump 走慢路径由 ALIGN 补列；
 * 全新库直接建列；无存量回填。
 * v22：chat_session 新增软删除与异步复制四列（deleted_at_ms / copy_status /
 * copy_source_session_id / copy_source_seq，全 NULL 允许）。老库（v21）靠本轮
 * bump 走慢路径由 ALIGN 补列；全新库直接建列；无存量回填。
 * v23（vfs-unified-path-rework）：vfs_entry / vfs_revision / message_checkpoint /
 * workplace 两规则表 / skills 负清单五组 canonical DDL 换新形态（统一路径树 +
 * 全局发号版本表 + 紧凑检查点记录 + dir_path/path 规则键）；agent_definition 与
 * vfs_content_pack 两表从 canonical DDL 删除（智能体定义文件化、打包退役——存量
 * 两表由 vfs-unified-path-v1 迁移体抽回与 DROP）。老库（v22）靠本轮 bump 走慢路径，
 * 新形态表对老库是 no-op，实际重建搬行由 runPending 里的迁移体承担；全新库直接建出
 * 新形态。三条服务索引（idx_vfs_entry_parent / idx_vfs_revision_path /
 * idx_vfs_entry_content_hash）不进 canonical DDL——老库慢路径 DDL 阶段新列尚不存在，
 * 建索引会炸整个事务；由迁移体重建表后立即创建 + align 之后收口点幂等创建。
 * v24：llm_saved_model 新增 enabled 列（模型启用/关闭开关，model-enable-toggle）。
 * 老库（v23）靠本轮 bump 走慢路径由 ALIGN 补列；DEFAULT 1 让存量行全部为启用态，
 * 无存量回填；全新库由 DDL 直建。不登记 schema-migrations 条目——纯加列无数据
 * 搬运，走 v12/v21/v22 的列对齐通道先例。
 * v25（skill-register 迭代）：技能负清单 `skill_disabled_rule` 退役，换技能注册表
 * `skill_register (scope_key, skill_name, enabled)`。老库（v24）靠本轮 bump 走慢路径：
 * 新表由 DDL 建出，存量禁用行由 skill-register-v1 迁移体搬入（只插 `scope_key,
 * skill_name`，enabled=0——行存在=禁用的旧语义映射为显式列），搬完 DROP 旧表；
 * 全新库直接建新表、迁移体自检 no-op。R7：已关闭技能迁移后保持关闭。
 */
export const SCHEMA_BOOT_VERSION = 25;

/** 各模块 DDL 语句，按依赖安全顺序排列。 */
export const NOVEL_MASTER_SCHEMA_STATEMENTS: readonly string[] = [
    ...VFS_SCHEMA_STATEMENTS,
    ...VFS_REVISION_SCHEMA_STATEMENTS,
    ...VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    ...MESSAGE_CHECKPOINT_SCHEMA_STATEMENTS,
    ...KKV_SCHEMA_STATEMENTS,
    ...SESSION_KKV_SCHEMA_STATEMENTS,
    ...FILE_CACHE_SCHEMA_STATEMENTS,
    ...SESSION_RUN_STATE_SCHEMA_STATEMENTS,
    ...USAGE_RECORD_SCHEMA_STATEMENTS,
    ...CHAT_SCHEMA_STATEMENTS,
    ...WORKPLACE_SCHEMA_STATEMENTS,
    ...SMART_SORT_RULE_SCHEMA_STATEMENTS,
    ...SKILLS_SCHEMA_STATEMENTS,
    ...SKSP_SCHEMA_STATEMENTS,
    ...PROVIDER_SCHEMA_STATEMENTS,
    // v11：正则系统移除，幂等清理两表（idx_regex_rule_group_sort 随表消亡）；
    // 先子表后父表，避免未来开启 FK 约束时 DROP 顺序问题。
    "DROP TABLE IF EXISTS regex_rule;",
    "DROP TABLE IF EXISTS regex_group;",
];

/**
 * v1.5.23 之前上线的 schema migration id 清单。
 *
 * 本版本最低支持 v1.5.23，这些 migration 的逻辑已融入 canonical DDL 与 align（或
 * 已不再需要），源文件已删除，不再在 {@link SchemaMigrations.runPending} 阵列里执行。
 * 但运行时仍需确认老库走过它们——若表里一条都没登记、又探测到 legacy 形态，
 * 说明用户跳过了 v1.5.23 直接到本版本，须 fail-fast 提示先升级。
 *
 * 前三条（vfs-entry-id-redesign-v1、session-agent-config-v2、
 * project-agent-config-cleanup-v1）为第二轮退役：所有 ≥v1.4.27 的库都已应用过。
 * 第三轮退役：orphan-revision-gc-v1、table-constraints-v1b——所有
 * ≥v1.4.28 的库都已应用过，最低支持版本随之升至 v1.4.28。
 * 第四轮退役：usage-cache-model-backfill-v1（数据回填，v1.5.4 首发引入）——
 * 所有 ≥v1.5.5 的库都已应用过，最低支持版本随之升至 v1.5.5。
 * 第五轮退役（2026-10-05）：retire-pref-session-fs-version-check-v1（v1.5.12）、
 * workplace-dir-rule-smart-field-v1（v1.5.17）、rename-smart-sort-rule-example-v1
 * （v1.5.17）、add-smart-sort-capture-kind-v1（v1.5.17）、
 * add-mcp-file-path-snapshot-v1（v1.5.20）、dedup-file-cache-storage-v1（v1.5.22）
 * ——最晚一条首发 tag 为 v1.5.22，所有 ≥v1.5.23 的库都已应用过，
 * 最低支持版本随之升至 v1.5.23（基线算法＝最晚退役条目首发 tag + 1）。
 */
export const BASELINE_MIGRATION_IDS: readonly string[] = [
    "saved-model-identity-v1",
    "provider-identity-v1",
    "drop-chat-session-user-vfs-pending-v1",
    "rename-worktree-tables-to-workplace-v1",
    "vfs-content-blob-zlib-v1",
    "vfs-revision-ref-count-v1",
    "vfs-entry-id-redesign-v1",
    "session-agent-config-v2",
    "project-agent-config-cleanup-v1",
    "orphan-revision-gc-v1",
    "table-constraints-v1b",
    "usage-cache-model-backfill-v1",
    "retire-pref-session-fs-version-check-v1",
    "workplace-dir-rule-smart-field-v1",
    "rename-smart-sort-rule-example-v1",
    "add-smart-sort-capture-kind-v1",
    "add-mcp-file-path-snapshot-v1",
    "dedup-file-cache-storage-v1",
];

/**
 * 最低支持版本——单一常量。
 *
 * 抬基线时只改这里与本文件的文档注释，别再散落字面量，
 * 免得下一轮又漏改（第五轮之前 v1.4.27/v1.4.28 的旧字面量就散在注释里）。
 */
const BASELINE_MINIMUM_VERSION = "v1.5.23";

/** 老库升级失败提示（descriptor）：指引用户先升到最低支持版本，文案在 core catalog。 */
const BASELINE_TOO_OLD_MESSAGE: CoreMessageDescriptor = {
    key: "error.infra.baseline_too_old",
    params: { minimum_version: BASELINE_MINIMUM_VERSION },
};

/**
   * 版本基线检查：migration runner 之前 fail-fast。
   *
   * 判断逻辑：`schema_migrations` 表里必须至少有一条 baseline id 被登记；
   * 一条都没登记、且探测到 legacy 形态时，判定为跨大版本升级，报错拦下。
   * 全新空库（无 legacy 表征）不触发——首次安装是新装路径。
   *
   * **五域形态（vfs_entry 存在 scope_key 列）在此放行，不 fail-fast**（spec 变更点 7 /
   * T-MIG5）：五域库是 vfs-unified-path-v1 迁移体的处理对象，放行至其后 runPending 里的
   * 迁移执行——本函数的全部探测分支都是 fail-fast 语义，「需走迁移的库拦下来」的意图与
   * 现有行为模式相反，照旧实现会把五域库拦死。下方实际 fail-fast 探测共 7 组（S-10 清点），
   * 每组都只命中比五域更老的形态：① vfs_entry 缺 content_hash；② llm_saved_model 缺 id 列；
   * ③ worktree_* 规则表残留；④ vfs_entry entry_id 非主键；⑤ chat_session 缺
   * agent_config_json；⑥ vfs_revision 非 WITHOUT ROWID；⑦ chat_project.agent_config_json
   * 残留。五域形态（entry_id 主键 + content_hash 列 + WITHOUT ROWID revision + 有
   * agent_config_json）不命中任何一组。
   *
   * **vfs_entry 缺 content_hash 列的形态单列前置判定**（不在 `hasBaseline`
   * 短路之内）：见下方前置探测的注释——v1.3.10~v1.4.06 库已被 baseline 登记
   * 命中提前 return，漏判就会拿裸 `no such column` 顶掉升级提示。`some()` 语义不动。
   */
// nm-style: keep-bare — 拆对象成员后的源级导出，供 baseline 测试直调（启动加载对外只留 init）。
export async function assertMinimumBaseline(tx: TdbcConnection): Promise<Result<void, AppError>> {
        await SchemaMigrationsTable.ensure(tx);
        const applied = await SchemaMigrationsTable.listAppliedIds(tx);

    // `vfs_entry` 存在但缺 `content_hash` 列 → vfs-entry-id-redesign-v1 之前的老库形态。
    // 与 hasBaseline 是否命中无关：`saved-model-identity-v1` 自 v1.3.10 起就登记，
    // v1.3.10~v1.4.06 这段库的 `BASELINE_MIGRATION_IDS.some()` 必命中并提前 return，
    // 若只依赖它来判老库形态，这类库会一路走到慢路径 DDL 的
    // `CREATE INDEX idx_vfs_entry_content_hash ON vfs_entry(content_hash)` 裸炸
    // `no such column`，把本应给出的升级提示顶掉。故单列此探测。
    const parser = new SqlTemplateParser();
    const contentHashProbeTables = await TdbcTemplate.query<{ name: string }>(tx, parser, BootstrapProbeSql.probeTable, { tableName: "vfs_entry" });
    if (contentHashProbeTables.length > 0) {
        const contentHashProbeCols = await TdbcTemplate.query<{ name: string }>(tx, parser, BootstrapProbeSql.probeVfsEntryColumns, {});
        if (!contentHashProbeCols.some((c) => c.name === "content_hash")) return Result.err(new AppError("INFRA_BASELINE_TOO_OLD", { descriptor: BASELINE_TOO_OLD_MESSAGE }));
    }

    if (BASELINE_MIGRATION_IDS.some((id) => applied.has(id))) return Result.ok(undefined);

    // 任一 legacy 形态命中即视为未升级到最低支持版本。
    // `llm_saved_model` 无 `id` 列 → 常见老库尚未走 saved-model-identity-v1。
    const savedModelTables = await TdbcTemplate.query<{ name: string }>(tx, parser, BootstrapProbeSql.probeTable, { tableName: "llm_saved_model" });
    if (savedModelTables.length > 0) {
        const savedModelCols = await TdbcTemplate.query<{ name: string }>(tx, parser, BootstrapProbeSql.probeSavedModelColumns, {});
        if (!new Set(savedModelCols.map((c) => c.name)).has("id")) return Result.err(new AppError("INFRA_BASELINE_TOO_OLD", { descriptor: BASELINE_TOO_OLD_MESSAGE }));
    }

    // 存在 `worktree_*` 规则表 → 未走 rename-worktree-tables-to-workplace-v1。
    const worktreeRuleRows = await TdbcTemplate.query<{ name: string }>(tx, parser, BootstrapProbeSql.probeWorktreeRuleTable, {});
    if (worktreeRuleRows.length > 0) return Result.err(new AppError("INFRA_BASELINE_TOO_OLD", { descriptor: BASELINE_TOO_OLD_MESSAGE }));

    // `vfs_entry` 存在但 `entry_id` 不是主键（旧形态 pk 是 `path`）→ 未走 vfs-entry-id-redesign-v1。判据与原迁移自身的探测一致。
    const vfsEntryTables = await TdbcTemplate.query<{ name: string }>(tx, parser, BootstrapProbeSql.probeTable, { tableName: "vfs_entry" });
    if (vfsEntryTables.length > 0) {
        const vfsEntryCols = await TdbcTemplate.query<{ name: string; pk: number }>(tx, parser, BootstrapProbeSql.probeVfsEntryPkColumns, {});
        const entryId = vfsEntryCols.find((c) => c.name === "entry_id");
        if (!(entryId != null && entryId.pk > 0)) return Result.err(new AppError("INFRA_BASELINE_TOO_OLD", { descriptor: BASELINE_TOO_OLD_MESSAGE }));
    }

    // `chat_session` 存在但缺 `agent_config_json` 列 → 未走 session-agent-config-v2（该迁移/DDL 在 v1.4.21 前后引入此列）。
    const chatSessionTables = await TdbcTemplate.query<{ name: string }>(tx, parser, BootstrapProbeSql.probeTable, { tableName: "chat_session" });
    if (chatSessionTables.length > 0) {
        const chatSessionCols = await TdbcTemplate.query<{ name: string }>(tx, parser, BootstrapProbeSql.probeChatSessionColumns, {});
        if (!chatSessionCols.some((c) => c.name === "agent_config_json")) return Result.err(new AppError("INFRA_BASELINE_TOO_OLD", { descriptor: BASELINE_TOO_OLD_MESSAGE }));
    }

    // `vfs_revision` 存在但未切 WITHOUT ROWID（table-constraints-v1b 的独有形态变化，canonical DDL 之外没有别处会改它）
    // → 未走 table-constraints-v1b（< v1.4.28）。判据与原迁移自身的探测一致；查询异常/空结果的保守方向是 false（新装路径不触发）。
    const vfsRevisionRows = await TdbcTemplate.query<{ sql: string | null }>(tx, parser, BootstrapProbeSql.probeTableCreateSql, { tableName: "vfs_revision" });
    if (vfsRevisionRows.length > 0 && vfsRevisionRows[0]?.sql != null && !/WITHOUT\s+ROWID/i.test(String(vfsRevisionRows[0]?.sql ?? ""))) {
        return Result.err(new AppError("INFRA_BASELINE_TOO_OLD", { descriptor: BASELINE_TOO_OLD_MESSAGE }));
    }

    // `chat_project` 存在且 `agent_config_json` 有非 NULL 残留 → 未走 project-agent-config-cleanup-v1（该功能已下线，新库不会再写入非 NULL）。
    const chatProjectTables = await TdbcTemplate.query<{ name: string }>(tx, parser, BootstrapProbeSql.probeTable, { tableName: "chat_project" });
    if (chatProjectTables.length > 0) {
        const chatProjectCols = await TdbcTemplate.query<{ name: string }>(tx, parser, BootstrapProbeSql.probeChatProjectColumns, {});
        if (chatProjectCols.some((c) => c.name === "agent_config_json")) {
            const chatProjectRows = await TdbcTemplate.query<{ cnt: number }>(tx, parser, BootstrapProbeSql.countChatProjectAgentConfigResidue, {});
            if (Number(chatProjectRows[0]?.cnt ?? 0) > 0) return Result.err(new AppError("INFRA_BASELINE_TOO_OLD", { descriptor: BASELINE_TOO_OLD_MESSAGE }));
        }
    }
        return Result.ok(undefined);
}

/**
 * Novel Master bootstrap 启动入口（对象唯一公开方法）：DDL 编排 + 迁移 + 基线校验 +
 * 内置数据 seed + 启动维护段。负责人裁决：启动加载不应有其它对外有效方法，
 * 对外只暴露 init（基线检查与根行种子是模块级函数，供测试源级直调）。
 *
   * 确保所有实体表存在并写入内置 provider。可安全重复调用。
   *
   * **入口清进程内派生缓存（2026-09-30）**：bootstrap 是双端「拿到库句柄」的
   * 必经之路，也是**整库被替换后**的唯一收口——备份导入 / 云同步 pull 的流程是
   * `close 连接 → 覆盖库文件 → 重新 open + bootstrap`（desktop 侧见
   * `rebootstrapDesktopRuntime` / `db-backup.service`）。at-rest 压缩正文的
   * 进程内解压产物层（`infra/content-cache`）若不在这里清，就会出现「同一 id
   * 在库里是旧正文、内存里是新正文」的陈旧读数（编辑后 pull 回旧库即可复现）。
   * 内容池按内容哈希索引、本身免清（同 hash 必同明文），一起清是为了守住
   * 「派生缓存与库同寿命」这条一句话能讲清的纪律。
   *
     * @param conn - 已打开的 TDBC 连接
     * @param hooks - 只供测试注入的迁移期回调（步骤通知），生产不传
   */
export const NovelMasterBootstrap = {
    async init(conn: TdbcConnection, hooks?: SchemaMigrationHooks): Promise<void> {
        decodedContentCache.clear();
        const parser = new SqlTemplateParser();
        // 必须在事务外、快路径提前返回之前：事务内切 WAL 会报错；busy_timeout 是
        // 连接级属性不持久，每次打开都要设（WAL 是库文件的持久属性，开过一次即保持）。
        await conn.execute("PRAGMA busy_timeout = 5000");
        await conn.execute("PRAGMA journal_mode = WAL");
        await conn.transaction(async (tx) => {
            const bootRows = await TdbcTemplate.query<{ user_version: number }>(tx, parser, BootstrapProbeSql.probeUserVersion, {});
            if (Number(bootRows[0]?.user_version ?? 0) >= SCHEMA_BOOT_VERSION) {
                // 快路径：表结构已与当前 DDL/列对齐合同一致，跳过数十次 CREATE/PRAGMA。
                TdbcTransaction.unwrapOrRollback(await assertMinimumBaseline(tx));
                await SchemaMigrations.runPending(tx, hooks);
                await seedRootEntry(tx);
                await BuiltinProviders.seed(tx);
                await BuiltinSmartSortRules.seed(tx);
                return;
            }

            // 基线检查先于 DDL：低版本老库的表形态可能与 canonical DDL 不兼容
            //（如 legacy vfs_entry（path 主键）没有 content_hash 列，索引 DDL 会以
            //「no such column」炸掉、顶掉本应给出的升级提示）。事务内抛错整体回滚，
            // 先后顺序对非 legacy 库无持久影响。
            TdbcTransaction.unwrapOrRollback(await assertMinimumBaseline(tx));
            for (const sql of NOVEL_MASTER_SCHEMA_STATEMENTS) {
                await tx.execute(sql);
            }
            await SchemaMigrations.runPending(tx, hooks);
            await SchemaColumnAlign.align(tx);
            // parent_session_id 索引不能放在 DDL 里——老库升级路径下 DDL 阶段该列还没被
            // ALIGN 加上，CREATE INDEX 会炸。这里在 ALIGN 之后幂等建一次，保证新老库都有。
            // DDL 通道豁免（schema.generated / schema-migrations 同款）：对齐期补建索引不进 mapper。
            await tx.execute("CREATE INDEX IF NOT EXISTS idx_chat_session_parent ON chat_session(parent_session_id)");
            // 统一路径三服务索引同口径（v23，spec 变更点 9）：canonical DDL 不含它们——老库
            // 慢路径 DDL 阶段 parent_path 与 vfs_revision.path 两列尚不存在，建索引会炸整个
            // 事务。老库由 vfs-unified-path-v1 迁移体重建表后立即建出（收口点语句随之成为
            // no-op）；这里幂等补齐新装库与迁移库。idx_vfs_entry_content_hash 是 blob 触发器
            // DELETE/UPDATE 守卫子查询的部分索引（v19 语义，随旧表 DROP 消失故同批重建）。
            await tx.execute("CREATE INDEX IF NOT EXISTS idx_vfs_entry_parent ON vfs_entry(parent_path)");
            await tx.execute("CREATE INDEX IF NOT EXISTS idx_vfs_revision_path ON vfs_revision(path, version)");
            await tx.execute("CREATE INDEX IF NOT EXISTS idx_vfs_entry_content_hash ON vfs_entry(content_hash) WHERE content_hash IS NOT NULL");
            await seedRootEntry(tx);
            await BuiltinProviders.seed(tx);
            await BuiltinSmartSortRules.seed(tx);
            // user_version 为整数 pragma，不能参数绑定。
            // PRAGMA 赋值不接受绑定参数（SQLite 平台限制），版本值来自程序常量——唯一保留在 TS 的 bootstrap SQL 写语句。
            await tx.execute(`PRAGMA user_version = ${SCHEMA_BOOT_VERSION}`);
        });

        // D1：内置技能 seed 挂事务之后的公共路径（快/慢两分支共用本出口；放事务内
        // 会与 createSkillsService 内部基于外层 conn 的 VfsService 装配嵌套冲突）。
        // 种入属可选内容——失败仅记日志不阻断启动，下次启动幂等重试。两条失败通道
        // 都要记：`Result.err` 是域内已知失败（技能读/写），throw 是 SQL 级未知异常。
        try {
            const seeded = await BuiltinSkills.seed(conn);
            if (!seeded.ok) log.warn("内置技能种入失败（不阻断启动，下次启动重试）", { error: seeded.error });
        } catch (error) {
            log.warn("内置技能种入失败（不阻断启动，下次启动重试）", { error });
        }

        // 启动段补种 general.yaml（变更点 9 / §3.4）：与 seed-builtin-skills 同段，
        // 失败仅记日志不阻断启动，下次启动幂等重试。
        try {
            const seeded = await BuiltinGeneralAgent.seed(conn);
            if (!seeded.ok) log.warn("general.yaml 补种失败（不阻断启动，下次启动重试）", { error: seeded.error });
        } catch (error) {
            log.warn("general.yaml 补种失败（不阻断启动，下次启动重试）", { error });
        }

        // 启动维护段（变更点 9）：显式装配六个内置任务（驱动注册之后、任何
        // Maintenance.schedule / runAllAtStartup 之前，重复调用幂等），再挂
        // Maintenance.runAllAtStartup，替代退役的
        // IntegrityRepairRegistry 注册点——六个内置任务（version-cleanup / blob-gc /
        // file-cache-gc / checkpoint-record-gc / checkpoint-backfill / purge-deleted）
        // 各执行一次，承接上次运行途中被中断的工作；单任务失败只记日志不阻断启动，
        // 任务全部幂等，下次启动重试。purge-deleted 的两端启动触发点（desktop
        // connection / mobile startup-cleanup）由本段承接，不再各自显式调用。
        try {
            // 就地装配六个内置任务（幂等）：已登记的任务跳过，重复启动不重复注册；
            // version-cleanup 的保留上限读取口在装配时注入，run 时每次现读（T-GC2）。
            const registered = new Set(Maintenance.registeredIds());
            for (const task of [BlobGcTask, FileCacheGcTask, CheckpointRecordGcTask, CheckpointBackfillTask, PurgeDeletedTask]) {
                if (!registered.has(task.id)) Maintenance.register(task);
            }
            if (!registered.has("version-cleanup")) {
                Maintenance.register(createVersionCleanupTask(async (runConn) => {
                    const rawLimit = await createPersistentPreferencesManager(runConn).getPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT);
                    return VfsVersionRetention.parse(rawLimit.ok ? rawLimit.value : undefined);
                }));
            }
            await Maintenance.runAllAtStartup(conn);
        } catch (error) {
            log.warn("启动维护任务执行失败（不阻断启动，下次启动重试）", { error });
        }
    },
} as const;

/**
   * 种根行 `/` 与顶层挂载目录（变更点 9 / M3-15③）：canonical DDL 只建表不插行，
   * 新装库的根行由本种子段创建、迁移库由 vfs-unified-path-v1 迁移体步骤 4 补种，
   * 两处口径一致（path='/'、entry_kind='directory'、parent_path 空串、head_version=0）。
   * 顶层 `/meta`（技能 seed 的 ensureDir 也会建，显式种不依赖 seed 时序）、
   * `/workplace`（全局工作区根）与 `/projects`（项目挂载层）为三级同构目录的
   * 一级/顶层行——新装库无创建链经过它们，文件浏览器首屏即依赖（spec §3.1
   * 各级真实目录行）。快/慢两路都跑（幂等 INSERT OR IGNORE，重入为 no-op）。
   *
   * DDL 通道豁免（idx_chat_session_parent 同款）：单条幂等种子语句、无复用面，
   * 不进 mapper。mtime_ms 取进程时钟（种子行无展示语义，列 NOT NULL 仅为满足 DDL）。
   */
// nm-style: keep-bare — 拆对象成员后的源级导出（init 事务内自调用，测试可直调）。
export async function seedRootEntry(tx: TdbcConnection): Promise<void> {
        const now = Date.now();
        await tx.execute(`INSERT OR IGNORE INTO vfs_entry (path, parent_path, entry_kind, head_version, mtime_ms) VALUES ('/', '', 'directory', 0, ${now})`);
        await tx.execute(`INSERT OR IGNORE INTO vfs_entry (path, parent_path, entry_kind, head_version, mtime_ms) VALUES ('/meta', '/', 'directory', 0, ${now})`);
        await tx.execute(`INSERT OR IGNORE INTO vfs_entry (path, parent_path, entry_kind, head_version, mtime_ms) VALUES ('/workplace', '/', 'directory', 0, ${now})`);
        await tx.execute(`INSERT OR IGNORE INTO vfs_entry (path, parent_path, entry_kind, head_version, mtime_ms) VALUES ('/projects', '/', 'directory', 0, ${now})`);
}
