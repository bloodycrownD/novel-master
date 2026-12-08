/**
 * `vfs-unified-path-v1`：统一路径与全局发号的存量数据迁移（spec §6.1 十二步）。
 *
 * 五域 scope_key 库 → 单树绝对路径库：重建 `vfs_revision`（全局重编号 + path 列）、
 * `vfs_entry`（域内逻辑路径 → 绝对路径 + parent_path 派生）、`message_checkpoint`
 * （指针表 → 紧凑记录）、两规则表（scope 键 → dir_path/path 键），技能名规范化改名、
 * 智能体定义落文件、打包抽回、blob 计数重算、清缓存，最后事务内一致性校验。
 *
 * **执行形态（spec §6.0 已确认拍板）**：单事务、幂等、失败保持旧状态——任何一步抛错
 * → 整个 bootstrap 事务回滚 → 数据库保持迁移前完整状态。新装库（新 DDL 已建出统一
 * 路径形态，`vfs_entry` 无 scope_key 列）自检为 no-op 直接返回，重跑幂等。脏数据
 * （悬空指针 / 悬空 head / NULL 快照 / 无引用孤儿版本 / 锚点会话行已删）按「清洗 +
 * 计入可解释差额」处理，分项计数写迁移日志，不做 fail-fast——否则迁移在真机基准库上
 * 结构性失败。
 *
 * 本文件只承载十二步的顺序编排（与 spec §6.1 逐步对照）与步骤 11 的杂项收尾；
 * 各步骤的 IO 管线按职责拆在同目录文件：读旧表（legacy-reader）、建新表与搬数据
 * （legacy-table-rebuild）、迁移日志账本（migration-stats）、技能名迁移（skill-renamer）、
 * 智能体文件化（agent-materializer）、内容面收口（content-reconciler）、一致性校验
 * （consistency-verifier）、DDL 常量（migration-ddl）、测试失败注入（migration-test-hooks）。
 * 全部 SQL 经模板层执行（DML 走 mapper + TdbcTemplate，DDL 常量经同一桥），迁移体内
 * 不裸拿连接调 execute / query / batch。
 *
 * @module bootstrap/schema-migrations/vfs-unified-path-v1
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SqlTemplateParser } from "@/internal/infra/sql-template/index.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/template-helper.js";
import { LogFactory } from "@/api/common/log/logger.js";
import type { SchemaMigration } from "../schema-migration.types.js";
import { SqliteVfsContentStore } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-content-store.repository.js";
import { AgentMaterializer } from "./agent-materializer.js";
import { ContentReconciler } from "./content-reconciler.js";
import { ConsistencyVerifier } from "./consistency-verifier.js";
import { LegacyReader } from "./legacy-reader.js";
import { LegacyTableRebuild } from "./legacy-table-rebuild.js";
import { DROP_REV_MAP_TABLE_SQL, DROP_SKILL_DISABLED_SCOPE_INDEX_SQL } from "./migration-ddl.js";
import { MigrationStats } from "./migration-stats.js";
import { SkillRenamer } from "./skill-renamer.js";
import { VfsUnifiedPathMigrationSql } from "@/internal/generated/migration/vfs_unified_path_migration.mapper.generated.js";
import type {SchemaMigrationHooks} from "../schema-migration.types.js";

const log = LogFactory.create("bootstrap.migration.vfs-unified-path-v1");

/** id 必须与文件名 stem 一致（bootstrap-no-migrate 测试的注册完整性断言）。 */
export const VfsUnifiedPathV1: SchemaMigration = {
    id: "vfs-unified-path-v1",
    // nm-style: keep-public — SchemaMigration 注册表契约方法：迁移框架按注册表统一调度 up，单点生产调用是注册表结构使然，不是可内联的薄包装。
    async up(tx: TdbcConnection, hooks?: SchemaMigrationHooks): Promise<void> {
        const parser = new SqlTemplateParser();
        // 前置自检：无 scope_key 列 = 新装库 / 已迁移（重跑），no-op 直接返回（可重入）。
        const scopeKeyCols = await LegacyReader.countBy(tx, parser, VfsUnifiedPathMigrationSql.countScopeKeyColumns);
        if (scopeKeyCols === 0) {
            log.error("自检：vfs_entry 无 scope_key 列（新装库或已迁移）→ no-op");
            return;
        }
        // 步骤通知：只供测试注入（hooks 由 bootstrap 调用方传入），生产为 no-op。
        const notifyStep = hooks?.onStep;
        const stats = MigrationStats.empty();
        const contentStore = new SqliteVfsContentStore(tx);
        log.error("开始执行统一路径迁移（旧五域形态已探明）");

        // 步骤 1 + 2：前置断言（content 死列全空）→ 基线计数 → rev_map 构建。
        notifyStep?.("1");
        const { revMap } = await LegacyReader.read(tx, parser, stats);

        // 步骤 3：重建 vfs_revision（全局 PK + path 列 + idx_vfs_revision_path）。
        notifyStep?.("3");
        await LegacyTableRebuild.rebuildRevisions(tx, parser);

        // 步骤 4：重建 vfs_entry（绝对路径 + 目录补种 + head 换号 + 三索引 + 三触发器）。
        notifyStep?.("4");
        await LegacyTableRebuild.rebuildEntries(tx, parser, revMap, stats);

        // 步骤 5：重建检查点（锚点表 + payload + 删指针表）。
        notifyStep?.("5");
        const anchorStats = await LegacyTableRebuild.rebuildCheckpoints(tx, parser, revMap, stats);

        // 步骤 6：重建规则表。
        notifyStep?.("6");
        await LegacyTableRebuild.rebuildRules(tx, parser, stats);

        // 步骤 7：技能名迁移（随机 name + displayName + 前缀改名 + 负清单改写）。
        notifyStep?.("7");
        await SkillRenamer.migrate(tx, parser, stats);

        // 步骤 8：智能体定义文件化（tools 清洗 → YAML → 统一写入口 → DROP 表）。
        notifyStep?.("8");
        await AgentMaterializer.materialize(tx, parser, stats);

        // 步骤 9：打包抽回（T-MIG3 的注入点——hook 在本步开头抛错验证事务回滚）。
        notifyStep?.("9");
        await ContentReconciler.unpackPacks(tx, parser, contentStore, stats);

        // 步骤 10：blob 计数重算与无引用 blob 清理。
        notifyStep?.("10");
        await ContentReconciler.reconcileBlobs(tx, parser, stats);

        // 步骤 11：清缓存与杂项（file_cache 键含旧相对路径，重建成本为一次重读自愈；
        // skill_disabled_rule 不重建，冗余索引必须显式 DROP）。
        notifyStep?.("11");
        await TdbcTemplate.execute(tx, parser, VfsUnifiedPathMigrationSql.clearFileCacheRows, {});
        await TdbcTemplate.execute(tx, parser, DROP_SKILL_DISABLED_SCOPE_INDEX_SQL, {});

        // 步骤 12：事务内一致性校验（差额可解释制），收尾删 rev_map 临时表。
        notifyStep?.("12");
        await ConsistencyVerifier.verify(tx, parser, stats, anchorStats);
        await TdbcTemplate.execute(tx, parser, DROP_REV_MAP_TABLE_SQL, {});
        log.error(MigrationStats.summarize(stats));
    },
};
