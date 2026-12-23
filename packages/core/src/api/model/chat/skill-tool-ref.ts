/**
 * 技能跳转三元组（`skill` 卡片跳详情用）。
 *
 * @module api/model/chat/skill-tool-ref
 */

export interface SkillToolRef {
    readonly domain: "global" | "project";
    /** project 域定位用；global 域缺省。 */
    readonly projectId?: string;
    readonly name: string;
}
