/**
 * 技能实体（SKILL.md 经解析后的数据对象）与服务入参类型。
 *
 * @module api/model/skills/skill
 */

import type { MessageLike } from "@/api/common/i18n/index.js";
import type { ParsedSkillFrontMatter } from "./skill-front-matter.js";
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

/** 查询用位置：与 SkillLocation 同形，只是 name 可省（省了就列出整个域）。 */
export type SkillLocationFilter = Omit<SkillLocation, "name"> & { readonly name?: string };

/** 技能的附加文件：path 相对技能目录，content 为 UTF-8 文本（SKILL.md 由 skill 转出，不在这里）。 */
export interface SkillFile {
    readonly path: string;
    readonly content: string;
}

/** 新建技能：一组文件落进新技能目录，必须含 SKILL.md（人工新建只有它一条，ZIP 导入多几条）。 */
export interface SkillInsertParams {
    readonly skill: Skill;
    readonly files?: readonly SkillFile[];
}

/** 技能实体：技能目录快照 + SKILL.md front matter 解析结果。 */
export class Skill {
    readonly name: string;
    readonly domain: SkillDomain;
    readonly projectId: string | null;
    /** SKILL.md 原文；缺失为 null。 */
    readonly source: string | null;
    /** SKILL.md 条目的版本号（UUID 字符串或存量整数）；缺失为 null。 */
    readonly version: string | null;
    readonly description: string | null;
    readonly displayName: string | null;
    /** SKILL.md 的 status 恰好为 disabled。 */
    readonly disabled: boolean;
    /** front matter 合法且 name 与目录名一致。 */
    readonly valid: boolean;
    readonly invalidReason?: MessageLike;
    /** 同名的 project 副本盖掉了 global 版：只在合并视图里为 true。 */
    readonly overridden: boolean;

    /** 目录在但 SKILL.md 缺失：无效，原因 entry_file_missing。 */
    constructor(name: string, domain: SkillDomain, projectId: string | null, version: string | null);
    /** 读到 SKILL.md：带原文与解析结果；front matter 的 name 与目录名不一致判无效。 */
    constructor(name: string, domain: SkillDomain, projectId: string | null, version: string | null, source: string, parsed: ParsedSkillFrontMatter);
    constructor(name: string, domain: SkillDomain, projectId: string | null, version: string | null, source?: string, parsed?: ParsedSkillFrontMatter) {
        this.name = name;
        this.domain = domain;
        this.projectId = projectId;
        this.version = version;
        this.source = source ?? null;
        this.description = parsed?.description ?? null;
        this.displayName = parsed?.displayName ?? null;
        this.disabled = parsed?.disabled ?? false;
        this.overridden = false;
        if (source == null || parsed == null) {
            this.valid = false;
            this.invalidReason = { key: "error.skill.entry_file_missing" };
            return;
        }
        const dirMismatch = parsed.valid && parsed.name != null && parsed.name !== name;
        this.valid = parsed.valid && !dirMismatch;
        this.invalidReason = dirMismatch ? { key: "error.skill.name_dir_mismatch", params: { fm_name: parsed.name, dir: name } } : parsed.invalidReason;
    }

    /** 复制并改给定字段，其余不变；改了 name / domain / projectId 即换位置。 */
    with(patch: SkillPatch): Skill {
        return Object.assign(Object.create(Skill.prototype) as Skill, this, patch);
    }

    /** valid 且未禁用：计入生效（提示词索引 / `$` 候选 / 启用统计）。无效技能留在清单里供管理界面展示原因。 */
    get effective(): boolean {
        return this.valid && !this.disabled;
    }
}

export type SkillPatch = Readonly<Partial<Pick<Skill, "name" | "domain" | "projectId" | "description" | "displayName" | "disabled" | "overridden">>>;
