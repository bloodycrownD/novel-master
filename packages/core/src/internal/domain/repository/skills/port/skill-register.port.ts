/**
 * 技能注册表（skill_register）repository 端口。
 *
 * @module domain/repo/skills/skill-register.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";

/** 注册表行（全表枚举用）。 */
export interface SkillRegisterRow {
    readonly scopeKey: string;
    readonly skillName: string;
    readonly enabled: boolean;
}

/** 注册表行读写：无行 = 启用，行存 enabled（1=启用 / 0=关闭）。 */
export interface SkillRegisterPort {
    /** 列某域已关闭的技能名（enabled=0 行；listSkills / effectiveSkills 用）。 */
    listDisabledNames(scopeKey: string): Promise<Result<string[], AppError>>;

    /** 列全表行（跨 scope；后台孤儿行清理用）。 */
    listAllRows(): Promise<Result<SkillRegisterRow[], AppError>>;

    /** 开关：落关闭/开启（行不存在时兜底插行，INSERT OR REPLACE）。 */
    setEnabled(scopeKey: string, skillName: string, enabled: boolean): Promise<Result<void, AppError>>;

    /** 删一行（deleteSkill project 域连带 / 孤儿行清理）。 */
    removeRow(scopeKey: string, skillName: string): Promise<Result<void, AppError>>;

    /** 清空某域全部行（项目删除）。 */
    removeScope(scopeKey: string): Promise<Result<void, AppError>>;

    /** 按技能名清所有域的行（删除 global 技能防孤儿；含 'global' 域自身）。 */
    removeAllScopesByName(skillName: string): Promise<Result<void, AppError>>;

    /**
   * 把行的技能名从 from 改为 to（应用内改名迁行，注册表唯一的改名通道）。
   *
   * `scopeKey = null` 时迁移所有域（global 技能改名的连带口径，镜像
   * removeAllScopesByName）；project 域只迁 `(project:{pid}, from)` 单行。
   * 迁移用 UPDATE OR IGNORE + 清除旧行：目标行已存在时保留目标行及其
   * `enabled`、删掉源行，源行的 `enabled` 随之丢弃。目标名的残留行只可能
   * 来自 agent 直接改目录名留下的孤儿行，撞上时改名后的技能沿用残留行的
   * 开关状态。
   */
    renameByName(scopeKey: string | null, from: string, to: string): Promise<Result<void, AppError>>;

    /** 整域复制（项目复制 D1；enabled 随行带）。 */
    copyScopeRules(fromScopeKey: string, toScopeKey: string): Promise<Result<void, AppError>>;

    /**
   * 跨范围迁一行（moveSkill 的注册表迁移专用）：enabled 随行带。目标行已存在
   * 时保留目标行及其 `enabled`、丢弃源行（INSERT OR IGNORE + 清源行，与
   * renameByName 的撞行口径一致）。
   */
    moveRow(fromScopeKey: string, toScopeKey: string, skillName: string): Promise<Result<void, AppError>>;
}
