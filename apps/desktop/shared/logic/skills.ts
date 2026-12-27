/**
 * Desktop renderer 对 `@novel-master/core/model/skills` 与 `@novel-master/core/service/skills` 的具名薄再导出。
 * 禁止 `export *`；只放纯函数/类型，工厂与服务须走 IPC。
 *
 * core 侧 `SkillName.validate` / `validateDisplayName` 返回 Result（Err 带可翻译 descriptor）：本层经
 * `ErrorMessage.userOf` + `coreT` 翻译成 string 再导出，renderer 消费点零改动。
 * IPC 传普通对象（过主进程会丢原型），本层的 `SkillDtoCodec` 负责实体与 DTO 互转。
 */

import { ErrorMessage, type AppError } from "@novel-master/core/common";
import { Skill, SkillFrontMatterParser, SkillName, type SkillDomain } from "@novel-master/core/model/skills";
import type { IpcResult, SkillDto } from "../ipc-types.js";
import { coreT } from "./core-i18n.js";

export { SKILL_ENTRY_FILE, Skill, SkillDoc, SkillZip } from "@novel-master/core/model/skills";
export type { SkillDomain, SkillFile, SkillLocation, SkillPatch, SkillZipInfo } from "@novel-master/core/model/skills";

// nm-style: keep-tmp-rule — 文件是 core skills 出口的翻译/编解码聚合层，导出符号按 Skill 单数命名（同名旧站点已在基线）。
function validationIssue(error: AppError): string {
    return coreT(ErrorMessage.userOf(error) ?? error.message);
}

// nm-style: keep-public — shared/logic 是 core-descriptor→string 的翻译边界，且 skill-zip-import.test 以源码正则锁死 SkillInfoEditModal `import { …, validateSkillName } from "@shared/logic/skills"` 的消费契约；内联会破坏测试锁名。
export function validateSkillName(name: string): string | null {
    const validated = SkillName.validate(name);
    return validated.ok ? null : validationIssue(validated.error);
}

export function validateSkillDisplayName(displayName: string): string | null {
    const validated = SkillName.validateDisplayName(displayName);
    return validated.ok ? null : validationIssue(validated.error);
}

type SkillSourceParams = {
    readonly name: string;
    readonly domain: SkillDomain;
    readonly projectId: string | null;
    readonly version: string | null;
    readonly source: string;
};

export const SkillDtoCodec = {
    to(skill: Skill): SkillDto {
        return {
            name: skill.name,
            domain: skill.domain,
            projectId: skill.projectId,
            source: skill.source,
            version: skill.version,
            description: skill.description,
            displayName: skill.displayName,
            disabled: skill.disabled,
            valid: skill.valid,
            ...(skill.invalidReason != null ? { invalidReason: coreT(skill.invalidReason) } : {}),
            overridden: skill.overridden,
        };
    },
    reviveAll(result: IpcResult<SkillDto[]>): IpcResult<Skill[]> {
        return result.ok ? { ok: true, data: result.data.map((dto) => SkillDtoCodec.from(dto)) } : result;
    },
    /** IPC 边界重建 Skill 实例：DTO 由主进程 `to` 产出，字段齐全，只补回原型方法。 */
    from(dto: SkillDto): Skill {
        return Object.assign(Object.create(Skill.prototype) as Skill, dto);
    },
    fromSource(params: SkillSourceParams): Skill {
        return new Skill(params.name, params.domain, params.projectId, params.version, params.source, SkillFrontMatterParser.parse(params.source));
    },
} as const;
