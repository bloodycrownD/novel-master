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

import type { SqlValue, TdbcConnection } from "@/api/driver/tdbc.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { BootstrapProbeSql } from "@/internal/generated/migration/bootstrap_probe.mapper.generated.js";
import { TdbcTransaction } from "@/internal/infra/tdbc/logic/transaction-helper.js";
import type { CoreMessageDescriptor } from "@/api/common/i18n/keys.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import {
    CHAT_SCHEMA_STATEMENTS,
    FILE_CACHE_SCHEMA_STATEMENTS,
    KKV_SCHEMA_STATEMENTS,
    MCP_SCHEMA_STATEMENTS,
    PROVIDER_SCHEMA_STATEMENTS,
    SESSION_KKV_SCHEMA_STATEMENTS,
    SECRET_SCHEMA_STATEMENTS,
    SMART_SORT_RULE_SCHEMA_STATEMENTS,
    USAGE_RECORD_SCHEMA_STATEMENTS,
    VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    VFS_REVISION_SCHEMA_STATEMENTS,
    VFS_SCHEMA_STATEMENTS,
    WEBSITE_SCHEMA_STATEMENTS,
    WORKPLACE_SCHEMA_STATEMENTS,
} from "@/internal/generated/schema/schema.generated.js";
import { BuiltinProviders } from "./provider/seed-builtin-providers.js";
import { BuiltinSmartSortRules } from "./smart-sort-rule/builtin-smart-sort-rules.js";
import { BuiltinSkills } from "./skills/seed-builtin-skills.js";
import { BuiltinGeneralAgent } from "./agent/seed-general-agent.js";
// bootstrap 是核心层的组装根：启动时只跑补检查点缺口的自愈任务（下方启动段），不用 import 副作用。
import { SchemaColumnAlign } from "./schema-align/align-schema-columns.js";
import { SchemaMigrations, SchemaMigrationsTable } from "./schema-migrations/index.js";
import type { SchemaMigrationHooks, SchemaMigrationSecrets } from "./schema-migrations/schema-migration.js";
import { decodedContentCache } from "@/internal/infra/content-cache/logic/decoded-content-cache.js";

const log = LogFactory.create("bootstrap");

/**
 * 稳态 DDL + 列对齐合同版本。
 *
 * 变更 {@link NOVEL_MASTER_SCHEMA_STATEMENTS} 或 `SCHEMA_COLUMN_ALIGNMENTS` 时必须 +1，
 * 否则已升版库会走快路径而漏建表/漏补列。新增 schema migration 不必改此值
 * （快路径仍会执行 pending migration）。
 *
 * 与并行迭代撞号时以主干现值 +1 顺延——纪律是「DDL/ALIGN 变更必须 +1」本身，
 * 不是具体版本号。
 *
 * 现存特殊语句/形态的原因：
 * - NOVEL_MASTER_SCHEMA_STATEMENTS 尾部 regex_rule / regex_group 两条 DROP：正则系统
 *   已移除，靠幂等 DROP 清理老库与恢复旧备份库里的残留表（先子表后父表）。
 * - blob 触发器 `..._v2` 且 canonical DDL 同句 DROP 旧名：v2 触发器的 DELETE/UPDATE
 *   守卫子查询校验 content_hash 无其他引用，删共享 hash 的 revision 不再误删别的
 *   entry 的 blob；守卫子查询走 idx_vfs_entry_content_hash 部分索引，避免删行全表扫。
 * - chat_message 的历史列 content_encoding / content_blob / raw_json / provider_id / provider 由 chat-message-drop-legacy-columns-v1 删除；
 *   压缩列仍有非空行的老库不删那两列，列留着但不再读写。
 * - SQLite 的 CHECK 约束变更对已存在的表不生效，须配 migration rebuild（如规则表 sort_field 扩枚举）。
 * - chat_session 的 copy_status / copy_source_session_id / copy_source_seq 三列由 chat-session-drop-copy-columns-v1 清理 copying 占位后删除；
 *   同步复制不再有这些列。
 * - chat_session 的 agent_config_json 由 chat-session-split-agent-model-v1 拆成 agent_id / model_id 两列后删除；
 *   会话绑定与兜底模型分别读写这两列。
 * - chat_project 的 agent_config_json 由 chat-project-drop-agent-config-json-v1 删除；
 *   项目级智能体配置已下线，列里只是残留数据。
 * - chat_session 的 composer_draft_json 由 composer-draft-unify-v1 搬进 session kkv
 *   （composer/draft）后删除；输入框草稿与批注合并持久化，存草稿不再经过会话更新口。
 * - session_run_state 独立表与 chat_session.run_state 列已退役：运行状态只存在内存登记表
 *   （session-drop-run-state-v1 负责删列），半截正文/思考由消息表流式 assistant 行承担。
 * - chat_message.snapshot_version 记录消息快照截断点（旧 checkpoint_record 表与消息指针列由
 *   checkpoint-record-retire-v1 退役）；新库直接由 DDL 建出。
 * - vfs_revision 主键从全局 version 改为 (path, version) 复合键（版本号改 UUID、保留存量整数），
 *   vfs_entry.head_version 放开可空无类型且存量 0 → NULL，由 vfs-revision-path-version-v1 重建；
 *   新装库 canonical DDL 直接是新形态，该迁移对已新形态库为 no-op。
 * - 纯加列、无数据搬运的变更不登记 schema-migrations 条目，走列对齐（align）通道。
 */
export const SCHEMA_BOOT_VERSION = 47;

/** 各模块 DDL 语句，按依赖安全顺序排列。 */
export const NOVEL_MASTER_SCHEMA_STATEMENTS: readonly string[] = [
    ...VFS_SCHEMA_STATEMENTS,
    ...VFS_REVISION_SCHEMA_STATEMENTS,
    ...VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    ...KKV_SCHEMA_STATEMENTS,
    ...SESSION_KKV_SCHEMA_STATEMENTS,
    ...FILE_CACHE_SCHEMA_STATEMENTS,
    ...USAGE_RECORD_SCHEMA_STATEMENTS,
    ...CHAT_SCHEMA_STATEMENTS,
    ...WORKPLACE_SCHEMA_STATEMENTS,
    ...SMART_SORT_RULE_SCHEMA_STATEMENTS,
    ...SECRET_SCHEMA_STATEMENTS,
    ...PROVIDER_SCHEMA_STATEMENTS,
    ...MCP_SCHEMA_STATEMENTS,
    ...WEBSITE_SCHEMA_STATEMENTS,
    // 正则系统已移除：幂等 DROP 清理老库残留两表（idx_regex_rule_group_sort 随表消亡）；
    // 先子表后父表，避免未来开启 FK 约束时 DROP 顺序问题。
    "DROP TABLE IF EXISTS regex_rule;",
    "DROP TABLE IF EXISTS regex_group;",
];

/**
 * 对齐期补建的幂等索引与版本号写语句（DDL 通道豁免 mapper 的既有形态：migration-ddl.ts /
 * schema-migrations-table 同款——`*_SQL` 常量经 TdbcTemplate 下发，语句文本逐字不变）。
 * idx_chat_session_parent 与 schema-column-alignments.ts 的 afterAdd 同文：分属启动与
 * 对齐两条通道，共享常量会造装配循环 import，各留一份。
 */
const CREATE_CHAT_SESSION_PARENT_INDEX_SQL = "CREATE INDEX IF NOT EXISTS idx_chat_session_parent ON chat_session(parent_session_id)";
const CREATE_VFS_ENTRY_PARENT_INDEX_SQL = "CREATE INDEX IF NOT EXISTS idx_vfs_entry_parent ON vfs_entry(parent_path)";
const CREATE_VFS_REVISION_PATH_INDEX_SQL = "CREATE INDEX IF NOT EXISTS idx_vfs_revision_path ON vfs_revision(path, version)";
const CREATE_VFS_ENTRY_CONTENT_HASH_INDEX_SQL = "CREATE INDEX IF NOT EXISTS idx_vfs_entry_content_hash ON vfs_entry(content_hash) WHERE content_hash IS NOT NULL";
/** PRAGMA 赋值不接受绑定参数（SQLite 平台限制），版本值来自程序常量——保留在 TS 的 bootstrap SQL 写语句（bootstrap-probe.mapper.xml 头注同款豁免）。 */
const SET_SCHEMA_USER_VERSION_SQL = `PRAGMA user_version = ${SCHEMA_BOOT_VERSION}`;

/**
 * v1.5.23 之前上线的 schema migration id 清单。
 *
 * 本版本最低支持 v1.5.23，这些 migration 的逻辑已融入 canonical DDL 与 align（或
 * 已不再需要），源文件已删除，不再在 {@link SchemaMigrations.runPending} 阵列里执行。
 * 但运行时仍需确认老库走过它们——若表里一条都没登记、又探测到 legacy 形态，
 * 说明用户跳过了 v1.5.23 直接到本版本，须 fail-fast 提示先升级。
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
 * 抬基线时只改这里与本文件的文档注释，别再散落字面量；新基线 ＝ 最晚退役
 * migration 的首发 tag + 1。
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
   * **五域形态（vfs_entry 存在 scope_key 列）在此放行，不 fail-fast**：五域库是
   * vfs-unified-path-v1 迁移体的处理对象，放行至其后 runPending 里的迁移执行
   * ——本函数的全部探测分支都是 fail-fast 语义，「需走迁移的库拦下来」的意图与
   * 现有行为模式相反，照旧实现会把五域库拦死。下方实际 fail-fast 探测共 6 组，
   * 每组都只命中比五域更老的形态：① vfs_entry 缺 content_hash；② llm_saved_model 缺 id 列；
   * ③ worktree_* 规则表残留；④ vfs_entry entry_id 非主键；⑤ chat_session 既无
   * agent_config_json 也无 agent_id；⑥ vfs_revision 既非 WITHOUT ROWID 也非 (path, version) 复合主键。五域形态（entry_id 主键 +
   * content_hash 列 + WITHOUT ROWID revision + 有 agent_config_json 或 agent_id）不命中任何一组。
   *
   * **vfs_entry 缺 content_hash 列的形态单列前置判定**（不在 `hasBaseline`
   * 短路之内）：见下方前置探测的注释——漏判就会拿裸 `no such column`
   * 顶掉升级提示。
   */
// nm-style: keep-bare — 拆对象成员后的源级导出，供 baseline 测试直调（启动加载对外只留 init）。
export async function assertMinimumBaseline(tx: TdbcConnection): Promise<Result<void, AppError>> {
    const tdbcTemplate = new TdbcTemplate(tx);
        await SchemaMigrationsTable.ensure(tx);
        const applied = await SchemaMigrationsTable.listAppliedIds(tx);

    // `vfs_entry` 存在但缺 `content_hash` 列 → vfs-entry-id-redesign-v1 之前的老库形态。
    // 与 hasBaseline 是否命中无关：`saved-model-identity-v1` 自 v1.3.10 起就登记，
    // v1.3.10~v1.4.06 这段库的 `BASELINE_MIGRATION_IDS.some()` 必命中并提前 return，
    // 若只依赖它来判老库形态，这类库会一路走到慢路径 DDL 的
    // `CREATE INDEX idx_vfs_entry_content_hash ON vfs_entry(content_hash)` 裸炸
    // `no such column`，把本应给出的升级提示顶掉。故单列此探测。
    const contentHashProbeTables = await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeTable, { tableName: "vfs_entry" });
    if (contentHashProbeTables.length > 0) {
        const contentHashProbeCols = await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeVfsEntryColumns, {});
        if (!contentHashProbeCols.some((c) => c.name === "content_hash")) {
            return Result.err(new AppError("INFRA_BASELINE_TOO_OLD", { descriptor: BASELINE_TOO_OLD_MESSAGE }));
        }
    }

    if (BASELINE_MIGRATION_IDS.some((id) => applied.has(id))) {
        return Result.ok(undefined);
    }

    // 任一 legacy 形态命中即视为未升级到最低支持版本。
    // `llm_saved_model` 无 `id` 列 → 常见老库尚未走 saved-model-identity-v1。
    const savedModelTables = await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeTable, { tableName: "llm_saved_model" });
    if (savedModelTables.length > 0) {
        const savedModelCols = await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeModelColumns, {});
        if (!new Set(savedModelCols.map((c) => c.name)).has("id")) {
            return Result.err(new AppError("INFRA_BASELINE_TOO_OLD", { descriptor: BASELINE_TOO_OLD_MESSAGE }));
        }
    }

    // 存在 `worktree_*` 规则表 → 未走 rename-worktree-tables-to-workplace-v1。
    const worktreeRuleRows = await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeWorktreeRuleTable, {});
    if (worktreeRuleRows.length > 0) {
        return Result.err(new AppError("INFRA_BASELINE_TOO_OLD", { descriptor: BASELINE_TOO_OLD_MESSAGE }));
    }

    // `vfs_entry` 存在但 `entry_id` 不是主键（旧形态 pk 是 `path`）→ 未走 vfs-entry-id-redesign-v1。判据与原迁移自身的探测一致。
    const vfsEntryTables = await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeTable, { tableName: "vfs_entry" });
    if (vfsEntryTables.length > 0) {
        const vfsEntryCols = await tdbcTemplate.query<{ name: string; pk: number }>(BootstrapProbeSql.probeVfsEntryPkColumns, {});
        const entryId = vfsEntryCols.find((c) => c.name === "entry_id");
        if (!(entryId != null && entryId.pk > 0)) {
            return Result.err(new AppError("INFRA_BASELINE_TOO_OLD", { descriptor: BASELINE_TOO_OLD_MESSAGE }));
        }
    }

    // `chat_session` 存在但既无旧 `agent_config_json` 也无新 `agent_id` 列 → 未走 session-agent-config-v2（该迁移/DDL 在 v1.4.21 前后引入旧列；新版已拆成 agent_id / model_id）。正在升版、尚未跑迁移的库仍有旧列，不触发。
    const chatSessionTables = await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeTable, { tableName: "chat_session" });
    if (chatSessionTables.length > 0) {
        const chatSessionCols = await tdbcTemplate.query<{ name: string }>(BootstrapProbeSql.probeChatSessionColumns, {});
        if (!chatSessionCols.some((c) => c.name === "agent_config_json" || c.name === "agent_id")) {
            return Result.err(new AppError("INFRA_BASELINE_TOO_OLD", { descriptor: BASELINE_TOO_OLD_MESSAGE }));
        }
    }

    // `vfs_revision` 存在但既非 WITHOUT ROWID（table-constraints-v1b 形态）也非新的 (path, version) 复合主键
    // → 未走 table-constraints-v1b（< v1.4.28）。新形态（本版 canonical DDL / vfs-revision-path-version-v1）
    // 去掉 WITHOUT ROWID 但主键是 (path, version)，必须放行；判据与原迁移自身的探测一致。
    const vfsRevisionRows = await tdbcTemplate.query<{ sql: string | null }>(BootstrapProbeSql.probeTableCreateSql, { tableName: "vfs_revision" });
    if (vfsRevisionRows.length > 0 && vfsRevisionRows[0]?.sql != null && !/WITHOUT\s+ROWID/i.test(String(vfsRevisionRows[0]?.sql ?? ""))) {
        const vfsRevisionColInfo = await tdbcTemplate.query<Record<string, SqlValue> & { name: string; pk: number }>(BootstrapProbeSql.probeTableColumnInfo, { tableName: "vfs_revision" });
        const vfsRevisionPk = vfsRevisionColInfo
            .filter((column) => Number(column.pk) > 0)
            .sort((left, right) => Number(left.pk) - Number(right.pk))
            .map((column) => String(column.name));
        const isPathVersionKey = vfsRevisionPk.length === 2 && vfsRevisionPk[0] === "path" && vfsRevisionPk[1] === "version";
        if (!isPathVersionKey) {
            return Result.err(new AppError("INFRA_BASELINE_TOO_OLD", { descriptor: BASELINE_TOO_OLD_MESSAGE }));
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
   * **入口清进程内派生缓存**：bootstrap 是双端「拿到库句柄」的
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
     * @param secrets - 迁移体要用的、应用在启动装配时才拿得到的东西：密钥加密零件由应用按平台取出来传入
   */
export const NovelMasterBootstrap = {
    async init(conn: TdbcConnection, hooks?: SchemaMigrationHooks, secrets?: SchemaMigrationSecrets): Promise<void> {
        decodedContentCache.clear();
        // 必须在事务外、快路径提前返回之前：事务内切 WAL 会报错；busy_timeout 是
        // 连接级属性不持久，每次打开都要设（WAL 是库文件的持久属性，开过一次即保持）。
        await conn.execute("PRAGMA busy_timeout = 5000");
        await conn.execute("PRAGMA journal_mode = WAL");
        await conn.transaction(async (tx) => {
            const tdbcTemplate = new TdbcTemplate(tx);
            const bootRows = await tdbcTemplate.query<{ user_version: number }>(BootstrapProbeSql.probeUserVersion, {});
            if (Number(bootRows[0]?.user_version ?? 0) >= SCHEMA_BOOT_VERSION) {
                // 快路径：表结构已与当前 DDL/列对齐合同一致，跳过数十次 CREATE/PRAGMA。
                TdbcTransaction.unwrapOrRollback(await assertMinimumBaseline(tx));
                await SchemaMigrations.runPending(tx, hooks, secrets);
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
            await SchemaMigrations.runPending(tx, hooks, secrets);
            await SchemaColumnAlign.align(tx);
            // parent_session_id 索引不能放在 DDL 里——老库升级路径下 DDL 阶段该列还没被
            // ALIGN 加上，CREATE INDEX 会炸。这里在 ALIGN 之后幂等建一次，保证新老库都有。
            // DDL 通道豁免（schema.generated / schema-migrations 同款）：对齐期补建索引不进 mapper。
            await tdbcTemplate.execute(CREATE_CHAT_SESSION_PARENT_INDEX_SQL, {});
            // 统一路径三服务索引同口径：canonical DDL 不含它们——老库
            // 慢路径 DDL 阶段 parent_path 与 vfs_revision.path 两列尚不存在，建索引会炸整个
            // 事务。老库由 vfs-unified-path-v1 迁移体重建表后立即建出（收口点语句随之成为
            // no-op）；这里幂等补齐新装库与迁移库。idx_vfs_entry_content_hash 是 blob 触发器
            // DELETE/UPDATE 守卫子查询的部分索引（随旧表 DROP 消失故同批重建）。
            await tdbcTemplate.execute(CREATE_VFS_ENTRY_PARENT_INDEX_SQL, {});
            await tdbcTemplate.execute(CREATE_VFS_REVISION_PATH_INDEX_SQL, {});
            await tdbcTemplate.execute(CREATE_VFS_ENTRY_CONTENT_HASH_INDEX_SQL, {});
            await seedRootEntry(tx);
            await BuiltinProviders.seed(tx);
            await BuiltinSmartSortRules.seed(tx);
            await tdbcTemplate.execute(SET_SCHEMA_USER_VERSION_SQL, {});
        });

        // 内置技能 seed 挂事务之后的公共路径（快/慢两分支共用本出口；放事务内
        // 会与 createSkillsService 内部基于外层 conn 的 VfsManager 装配嵌套冲突）。
        // 种入属可选内容——失败仅记日志不阻断启动，下次启动幂等重试。两条失败通道
        // 都要记：`Result.err` 是域内已知失败（技能读/写），throw 是 SQL 级未知异常。
        try {
            const seeded = await BuiltinSkills.seed(conn);
            if (!seeded.ok) {
                log.warn("内置技能种入失败（不阻断启动，下次启动重试）", { error: seeded.error });
            }
        } catch (error) {
            log.warn("内置技能种入失败（不阻断启动，下次启动重试）", { error });
        }

        // 启动段补种 general.yaml：与 seed-builtin-skills 同段，
        // 失败仅记日志不阻断启动，下次启动幂等重试。
        try {
            const seeded = await BuiltinGeneralAgent.seed(conn);
            if (!seeded.ok) {
                log.warn("general.yaml 补种失败（不阻断启动，下次启动重试）", { error: seeded.error });
            }
        } catch (error) {
            log.warn("general.yaml 补种失败（不阻断启动，下次启动重试）", { error });
        }

        // 清理类任务（blob-gc / version-cleanup / file-cache-gc）不在启动时跑，
        // 也不在写入后定时跑——不看数据量的话清了也白清，统一由用户在「数据配置 → 数据清理」里手动触发。
    },
} as const;

    /**
   * 种根行 `/` 与顶层挂载目录：canonical DDL 只建表不插行，
   * 新装库的根行由本种子段创建、迁移库由 vfs-unified-path-v1 迁移体步骤 4 补种，
   * 两处口径一致（path='/'、entry_kind='directory'、parent_path 空串、head_version=NULL）。
   * 顶层 `/meta`（技能 seed 的 ensureDir 也会建，显式种不依赖 seed 时序）、
   * `/workplace`（全局工作区根）与 `/projects`（项目挂载层）为三级同构目录的
   * 一级/顶层行——新装库无创建链经过它们，文件浏览器首屏即依赖。
   * 快/慢两路都跑（幂等 INSERT OR IGNORE，重入为 no-op）。
   *
    * 快/慢两路都跑（幂等 INSERT OR IGNORE，重入为 no-op）。
     *
     * 种子语句走 bootstrap_probe mapper（seedRootDir 等四条）+ TdbcTemplate 绑定下发；
     * mtime_ms 取进程时钟（种子行无展示语义，列 NOT NULL 仅为满足 DDL）。
     */
// nm-style: keep-bare — 拆对象成员后的源级导出（init 事务内自调用，测试可直调）。
export async function seedRootEntry(tx: TdbcConnection): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        const now = Date.now();
        await tdbcTemplate.execute(BootstrapProbeSql.seedRootDir, { mtimeMs: now });
        await tdbcTemplate.execute(BootstrapProbeSql.seedMetaDir, { mtimeMs: now });
        await tdbcTemplate.execute(BootstrapProbeSql.seedWorkplaceDir, { mtimeMs: now });
        await tdbcTemplate.execute(BootstrapProbeSql.seedProjectsDir, { mtimeMs: now });
}
