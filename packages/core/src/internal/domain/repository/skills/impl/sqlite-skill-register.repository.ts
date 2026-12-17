/**
 * SQLite skill_register repository。
 *
 * @module domain/repo/skills/sqlite-skill-register.repository
 */

import { BaseRepository } from "../../common/base.repository.js";
import type { SkillRegisterPort, SkillRegisterRow } from "../port/skill-register.port.js";
import { SkillRegisterSql } from "@/internal/generated/sql/skills/skill_register.mapper.generated.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";

/** TDBC-backed `skill_register` repository。 */
export class SqliteSkillRegisterRepository extends BaseRepository implements SkillRegisterPort {
    /** nm-style: keep-public — 实现 SkillRegisterPort.listDisabledNames 端口方法；内联会把查询 SQL 搬进调用层。 */
    async listDisabledNames(scopeKey: string): Promise<Result<string[], AppError>> {
        const rows = await this.tdbcTemplate.query<{ skill_name: string }>(SkillRegisterSql.listDisabledNames, { scopeKey });
        return Result.ok(rows.map((row) => String(row.skill_name)));
    }

    /** nm-style: keep-public — 实现 SkillRegisterPort.listAllRows 端口方法；内联会把查询 SQL 搬进调用层。 */
    async listAllRows(): Promise<Result<SkillRegisterRow[], AppError>> {
        const rows = await this.tdbcTemplate.query<{ scope_key: string; skill_name: string; enabled: number }>(SkillRegisterSql.listAllRows, {});
        return Result.ok(rows.map((row) => ({ scopeKey: String(row.scope_key), skillName: String(row.skill_name), enabled: Number(row.enabled) !== 0 })));
    }

    async setEnabled(scopeKey: string, skillName: string, enabled: boolean): Promise<Result<void, AppError>> {
        // 开关路径必须允诺「开 = 表里这行明确 enabled=1」：先 UPDATE（行存在时改列），
        // 再 INSERT OR REPLACE（行不存在时兜底插行；行存在时整行替换为 enabled=目标值）。
        // 两种状态（无行 / 有行 enabled=1）在所有读方（listDisabledNames 只看 enabled=0）
        // 下等价。「无行可删 = 保持无行」的旧负清单口径在此不适用。
        const params = { scopeKey, skillName, enabled: enabled ? 1 : 0 };
        await this.tdbcTemplate.execute(SkillRegisterSql.setEnabledUpdate, params);
        await this.tdbcTemplate.execute(SkillRegisterSql.setEnabledInsert, params);
        return Result.ok(undefined);
    }

    async removeRow(scopeKey: string, skillName: string): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(SkillRegisterSql.removeRow, { scopeKey, skillName });
        return Result.ok(undefined);
    }

    /** nm-style: keep-public — 实现 SkillRegisterPort.removeScope 端口方法；内联会把删除 SQL 搬进调用层。 */
    async removeScope(scopeKey: string): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(SkillRegisterSql.removeScope, { scopeKey });
        return Result.ok(undefined);
    }

    /** nm-style: keep-public — 实现 SkillRegisterPort.removeAllScopesByName 端口方法；内联会把删除 SQL 搬进调用层。 */
    async removeAllScopesByName(skillName: string): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(SkillRegisterSql.removeAllScopesByName, { skillName });
        return Result.ok(undefined);
    }

    async renameByName(scopeKey: string | null, from: string, to: string): Promise<Result<void, AppError>> {
        // UPDATE OR IGNORE：撞 (scope_key, skill_name) 主键的目标行已存在时跳过不更新
        //（保留目标行及其 enabled、丢弃源行 enabled）；随后无条件清除旧行，被跳过的
        // 旧行不残留。scopeKey 为空时 mapper 的 scope 过滤整段不渲染（全 scope 改名）。
        const params: Record<string, unknown> = scopeKey == null ? { from, to } : { from, to, scopeKey };
        await this.tdbcTemplate.execute(SkillRegisterSql.renameByNameUpdate, params);
        await this.tdbcTemplate.execute(SkillRegisterSql.renameByNameDelete, params);
        return Result.ok(undefined);
    }

    /** nm-style: keep-public — 实现 SkillRegisterPort.copyScopeRules 端口方法；内联会把跨 scope 复制 SQL 搬进调用层。 */
    async copyScopeRules(fromScopeKey: string, toScopeKey: string): Promise<Result<void, AppError>> {
        await this.tdbcTemplate.execute(SkillRegisterSql.copyScopeRules, { fromScopeKey, toScopeKey });
        return Result.ok(undefined);
    }

    /** nm-style: keep-public — 实现 SkillRegisterPort.moveRow 端口方法；内联会把跨范围迁行 SQL 搬进调用层。 */
    async moveRow(fromScopeKey: string, toScopeKey: string, skillName: string): Promise<Result<void, AppError>> {
        // INSERT OR IGNORE：撞 (scope_key, skill_name) 主键的目标行已存在时跳过不插入
        //（保留目标行及其 enabled、丢弃源行 enabled）；随后无条件清除源行。
        // 撞行口径与 renameByName 一致（跨范围迁一行，enabled 随行带）。
        const params = { fromScopeKey, toScopeKey, skillName };
        await this.tdbcTemplate.execute(SkillRegisterSql.moveRowInsert, params);
        await this.tdbcTemplate.execute(SkillRegisterSql.moveRowDelete, params);
        return Result.ok(undefined);
    }
}
