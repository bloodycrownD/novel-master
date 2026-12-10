/**
 * 技能 ZIP 预检结果（R2 `SkillsService.previewSkillZip` 返回契约；数据类型随
 * 服务签名对外，从零件本体上移本目录——零件住 internal/domain/component/skills）。
 *
 * @module api/model/skills/skill-zip-preview
 */

/** 技能 zip 预检结果；`skillMd == null` 表示 zip 根缺少 SKILL.md。 */
export interface SkillZipPreview {
    /** front matter 的 name（可空：缺失或 zip 无 SKILL.md）。 */
    readonly name: string | null;
    /** front matter 的 description（可空）。 */
    readonly description: string | null;
    /** SKILL.md 全文（zip 根缺 SKILL.md 时为 null）。 */
    readonly skillMd: string | null;
    /** zip 内文件数（不含目录标记条目）。 */
    readonly fileCount: number;
    /** front matter 是否合法（供 UI 提示「将补全元数据」）。 */
    readonly valid: boolean;
}
