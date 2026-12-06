/**
 * 技能注册表（skill_register）repository 端口。
 *
 * @module domain/repo/skills/skill-register.port
 */

/** 注册表行（diff 与快照读取用）。 */
export interface SkillRegisterRow {
    readonly skillName: string;
    readonly enabled: boolean;
}

/** 注册表行读写：无行 = 启用，行存 enabled（1=启用 / 0=关闭）。 */
export interface SkillRegisterRepository {
    /** 列某域全部行（扫描 diff 与 enabled 拼装用）。 */
    listScopeRows(scopeKey: string): Promise<SkillRegisterRow[]>;

    /** 列某域已关闭的技能名（enabled=0 行；effectiveSkills 用）。 */
    listDisabledNames(scopeKey: string): Promise<string[]>;

    /** 扫描写回：插一行扫描到的技能（enabled=1；已存在时无操作，保住既有 enabled）。 */
    insertScanRow(scopeKey: string, skillName: string): Promise<void>;

    /** 开关：落关闭/开启（行不存在时兜底插行，INSERT OR REPLACE）。 */
    setEnabled(scopeKey: string, skillName: string, enabled: boolean): Promise<void>;

    /** 删一行（deleteSkill project 域连带）。 */
    removeRow(scopeKey: string, skillName: string): Promise<void>;

    /** 清空某域全部行（项目删除）。 */
    removeScope(scopeKey: string): Promise<void>;

    /** 按技能名清所有域的行（删除 global 技能防孤儿；含 'global' 域自身）。 */
    removeAllScopesByName(skillName: string): Promise<void>;

    /**
   * 把行的技能名从 from 改为 to（重命名迁移）。
   *
   * `scopeKey = null` 时迁移所有域（global 技能改名的连带口径，镜像
   * removeAllScopesByName）；project 域只迁 `(project:{pid}, from)` 单行。
   * 迁移用 UPDATE OR IGNORE + 清除旧行：目标行已存在时保留目标行及其
   * `enabled`、删掉源行，源行的 `enabled` 随之丢弃（旧负清单「两行等价、
   * 合并不丢信息」的口径在新表不成立）。触发前提很窄：目标名的目录已不在、
   * 但它的注册表行还没被下一次扫描清掉，改名后的技能沿用残留行的开关状态。
   */
    renameByName(
        scopeKey: string | null,
        from: string,
        to: string
    ): Promise<void>;

    /** 整域复制（项目复制 D1；enabled 随行带）。 */
    copyScopeRules(fromScopeKey: string, toScopeKey: string): Promise<void>;
}
