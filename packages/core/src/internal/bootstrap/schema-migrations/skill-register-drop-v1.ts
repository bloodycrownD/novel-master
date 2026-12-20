/**
 * `skill-register-drop-v1`：删除已废弃的技能注册表 `skill_register`。
 *
 * 技能启停状态改存各 SKILL.md 的 front matter `status`，注册表不再有读写方；
 * 仅保留历史迁移 `skill-register-v1` 与自检，本迁移幂等 DROP。
 *
 * @module bootstrap/schema-migrations/skill-register-drop-v1
 */

import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import type { SchemaMigration } from "./schema-migration.js";

const log = LogFactory.create("bootstrap.migration.skill-register-drop-v1");

/** 幂等删除注册表。 */
const DROP_SKILL_REGISTER_TABLE_SQL = "DROP TABLE IF EXISTS skill_register";

export const SkillRegisterDropV1: SchemaMigration = {
    id: "skill-register-drop-v1",
    // nm-style: keep-public — SchemaMigration 注册表契约方法：迁移框架按注册表统一调度 up。
    async up(tx: TdbcConnection): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        await tdbcTemplate.execute(DROP_SKILL_REGISTER_TABLE_SQL, {});
        log.error("migration dropped skill_register");
    },
};
