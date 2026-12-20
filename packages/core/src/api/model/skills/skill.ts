/**
 * 技能实体（SKILL.md 经解析后的数据对象）与服务入参类型。
 *
 * @module api/model/skills/skill
 */

import type { MessageLike } from "@/api/common/i18n/index.js";
import type { SkillDomain } from "./skill.schema.js";

/** 新建技能 SKILL.md 模板的正文变体（front matter 双端单源，只有正文不同）。 */
export type SkillDocBodyVariant = "desktop" | "mobile";

/** 技能位置：域 + 项目（project 域必带）+ 技能目录名。 */
export interface SkillLocation {
    readonly domain: SkillDomain;
    /** project 域必带；global 域缺省。 */
    readonly projectId?: string;
    readonly name: string;
}

/** 移动目标：域 + 项目（名字不变，不随移动携带）。 */
export interface SkillMoveTarget {
    readonly domain: SkillDomain;
    /** project 域必带；global 域缺省。 */
    readonly projectId?: string;
}

/** 查询条件：domain 必给（global / project），projectId 仅 project 域用，name 传了只查该技能。 */
export interface SkillQueryParams {
    readonly domain: SkillDomain;
    readonly projectId?: string;
    readonly name?: string;
}

/** 改技能：按 location 定位，只改传了的字段；source 给的是整篇 SKILL.md 新原文。 */
export interface SkillChanges {
    readonly location: SkillLocation;
    readonly newName?: string;
    readonly description?: string;
    readonly displayName?: string;
    readonly disabled?: boolean;
    readonly moveTo?: SkillMoveTarget;
    readonly source?: string;
}

/** 新建技能：文档模板或 ZIP 导入二合一。 */
export interface SkillInsertParams {
    readonly location: SkillLocation;
    readonly description: string;
    readonly displayName?: string;
    readonly source: { readonly kind: "doc"; readonly bodyVariant?: SkillDocBodyVariant } | { readonly kind: "zip"; readonly bytes: Uint8Array };
}

/** 从技能目录读出的实体字段。 */
export interface SkillData {
    readonly name: string;
    readonly domain: SkillDomain;
    readonly projectId: string | null;
    /** 技能目录内文件相对路径，字典序。 */
    readonly files: readonly string[];
    /** SKILL.md 原文；缺失为 null。 */
    readonly source: string | null;
    /** SKILL.md 条目的版本号；缺失为 0。 */
    readonly version: number;
    readonly description: string | null;
    readonly displayName: string | null;
    /** SKILL.md 的 status 恰好为 disabled。 */
    readonly disabled: boolean;
    /** front matter 合法且 name 与目录名一致。 */
    readonly valid: boolean;
    readonly invalidReason?: MessageLike;
}

/** 技能实体：技能目录快照 + SKILL.md front matter 解析结果。 */
export class Skill {
    readonly name: string;
    readonly domain: SkillDomain;
    readonly projectId: string | null;
    readonly files: readonly string[];
    readonly source: string | null;
    readonly version: number;
    readonly description: string | null;
    readonly displayName: string | null;
    readonly disabled: boolean;
    readonly valid: boolean;
    readonly invalidReason?: MessageLike;

    constructor(data: SkillData) {
        this.name = data.name;
        this.domain = data.domain;
        this.projectId = data.projectId;
        this.files = data.files;
        this.source = data.source;
        this.version = data.version;
        this.description = data.description;
        this.displayName = data.displayName;
        this.disabled = data.disabled;
        this.valid = data.valid;
        if (data.invalidReason != null) {
            this.invalidReason = data.invalidReason;
        }
    }
}
