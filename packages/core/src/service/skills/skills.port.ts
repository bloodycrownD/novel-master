/**
 * Skills service 端口：契约本体在 `domain/manager/skills/skills.port`，
 * 本文件只保留 service 侧既有导入路径（public barrel 与消费方不变）。
 *
 * @module service/skills/skills.port
 */

export type { SkillListScope, SkillListItem, SkillFileContent, SkillLocation, SkillWriteParams, SkillInfoChanges, SkillService } from "@/domain/manager/skills/skills.port.js";
