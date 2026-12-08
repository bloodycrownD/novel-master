/**
 * `skill-register-v1`：技能负清单 → 技能注册表的存量数据迁移（spec §10.3）。
 *
 * 老库（user_version=24）的 `skill_disabled_rule`（行存在=禁用的负清单）退役，
 * 换技能注册表 `skill_register (scope_key, skill_name, enabled)`：搬行（只插
 * `scope_key, skill_name` 两列，enabled 恒 0——已关闭技能迁移后保持关闭，R7）→
 * 核对新旧行数不等即抛错回滚（DROP 是不可逆点，INSERT OR IGNORE 静默吞行必须
 * 在这里堵死）→ DROP 旧表。全新库（新 DDL 已建出注册表、旧表不存在）自检为
 * no-op 直接返回；整个迁移跑在 bootstrap 单事务内，任何一步抛错 → 整个
 * bootstrap 事务回滚 → 数据库保持迁移前完整状态；登记与 up 同事务，失败
 * 登记不落库、下次重启重跑（可重入）。
 *
 * 搬行不用无 LIMIT 的整表 INSERT SELECT（quick-sqlite async execute 对它会永久
 * pending，退役迁移 workplace-dir-rule-smart-field-v1 的真机教训）——读全量后走
 * `TdbcTemplate.insertMultiValues` 分块批量插（本表行数极小：负清单只有被关过的
 * 技能）。迁移不写任何扫描派生值，行集跟上现实由首次 listSkills 对账负责（spec §5）。
 *
 * @module bootstrap/schema-migrations/skill-register-v1
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SqlTemplateParser } from "@/internal/infra/sql-template/index.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/template-helper.js";
import { LogFactory } from "@/api/common/log/logger.js";
import type { SchemaMigration, SchemaMigrationHooks } from "./schema-migration.types.js";
import { SkillRegisterMigrationSql } from "@/internal/generated/migration/skill_register_migration.mapper.generated.js";

const log = LogFactory.create("bootstrap.migration.skill-register-v1");

/** 步骤 5：DROP 旧表（DDL 通道豁免 mapper 的先例：migration-ddl.ts——CREATE/DROP/ALTER 语句不进 mapper xml）。 */
const DROP_SKILL_DISABLED_TABLE_SQL = "DROP TABLE IF EXISTS skill_disabled_rule";

/** id 必须与文件名 stem 一致（bootstrap-no-migrate 测试的注册完整性断言）。 */
export const SkillRegisterV1: SchemaMigration = {
    id: "skill-register-v1",
    // nm-style: keep-public — SchemaMigration 注册表契约方法：迁移框架按注册表统一调度 up，单点生产调用是注册表结构使然，不是可内联的薄包装。
    async up(tx: TdbcConnection, hooks?: SchemaMigrationHooks): Promise<void> {
        const parser = new SqlTemplateParser();
        // 步骤 0 自检 no-op：旧表不存在（新装库 / 已迁移 / 重入）直接返回。
        // 查询异常/空结果的保守方向：表不存在才跳过，存在就继续（误判 true 会漏搬）。
        const oldTables = await TdbcTemplate.query<{ n: number }>(tx, parser, SkillRegisterMigrationSql.countOldTable, {});
        if (Number(oldTables[0]?.n ?? 0) === 0) {
            log.error("自检：skill_disabled_rule 不存在（新装库或已迁移）→ no-op");
            return;
        }
        // 步骤通知：只供测试注入（hooks 由 bootstrap 调用方传入），生产为 no-op。
        hooks?.onStep?.("1");
        // 搬行：读旧表全量 → 批量插注册表（enabled 列恒绑 0；INSERT OR IGNORE 兜重复执行）。
        const oldRows = await TdbcTemplate.query<{ scopeKey: string; skillName: string }>(tx, parser, SkillRegisterMigrationSql.listOldDisabledRows, {});
        await TdbcTemplate.insertMultiValues(tx, parser, SkillRegisterMigrationSql.insertRegisterRows, oldRows.map((row) => [String(row.scopeKey), String(row.skillName), 0]));
        // DROP 前置核对（不可省）：两数不等即抛错——整个 bootstrap 事务回滚、迁移登记
        // 不落库。搬行若被 INSERT OR IGNORE 静默吞掉部分行，DROP 后无任何补救。
        const oldCount = Number((await TdbcTemplate.query<{ n: number }>(tx, parser, SkillRegisterMigrationSql.countOldRows, {}))[0]?.n ?? 0);
        const registerCount = Number((await TdbcTemplate.query<{ n: number }>(tx, parser, SkillRegisterMigrationSql.countRegisterRows, {}))[0]?.n ?? 0);
        // nm-throw: keep — 迁移 fail-fast 契约：搬行对账不等不可解释，抛错回滚停在旧状态（spec §10.3 步骤 4）。
        if (oldCount !== registerCount) throw new Error(`[skill-register-v1] 搬行对账不等：旧表 ${oldCount} 行，skill_register ${registerCount} 行——DROP 前中止并回滚`);
        // DROP 旧表：不可逆点在核对之后（老库升级路径 vfs-unified-path-v1 步骤 11 的
        // 冗余索引 DROP 已先行完成，顺序由 SCHEMA_MIGRATIONS 数组序保证）。
        await TdbcTemplate.execute(tx, parser, DROP_SKILL_DISABLED_TABLE_SQL, {});
        log.error(`migration moved ${registerCount} disabled row(s) into skill_register and dropped skill_disabled_rule`);
    },
};
