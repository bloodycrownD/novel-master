/**
 * 技能导入 / 新建链（R2 `SkillsService.importSkillZip` / `createSkillDoc`）的
 * 结果与入参枚举契约；数据类型随服务签名对外，从零件本体上移本目录——
 * 零件住 internal/domain/component/skills。
 *
 * @module api/model/skills/skill-import-outcome
 */

/** 新建技能 SKILL.md 模板的正文变体（front matter 双端单源，只有正文不同）。 */
export type SkillDocBodyVariant = "desktop" | "mobile";

/** 技能 zip 导入 / 新建落盘结果（与 VFS zip 导入 done 形态同构：写入 / 跳过计数）。 */
export interface SkillImportOutcome {
    /** 已写入的文件数。 */
    readonly written: number;
    /** 跳过数（新建语义零覆盖，恒为 0）。 */
    readonly skipped: number;
}
