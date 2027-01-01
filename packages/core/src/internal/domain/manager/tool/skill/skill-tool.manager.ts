import { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
/**
 * `skill` 工具：只保留 load 一个动作，按技能名（展示名或身份 name）装载生效副本的
 * SKILL.md 全文。
 *
 * 工具内部经 `skillManager` 按会话所属项目查生效技能、经 `skillsService` 读文件，不直接接触 vfs；name 缺失由
 * 入参校验拦下，失败走 Result 交还给 ToolRunner 统一处理。若本请求提示词
 * 已经注入过该技能全文（`referencedNames`），返回短提示代替正文。
 */
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { EffectiveSkillsCalculator } from "@/internal/domain/component/effective-skills/effective-skills.calculator.js";
import { SKILL_ENTRY_FILE } from "@/api/model/skills/skill-constants.js";
import type { SkillLocationFilter } from "@/api/model/skills/skill.js";
import { SKILL_TOOL_NAME, type Tool, type ToolDefinition, type ToolDescriptionInput } from "@/internal/domain/model/tool/tool.js";
import type { SkillToolContext } from "@/internal/domain/model/tool/tool-context.js";
import { SkillTruncationCalculator } from "../../../component/tool/skill-truncation.calculator.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { ToolWiring } from "../../../component/tool/tool-wiring-guard.js";

/** `skill` 工具输入：只有技能名。 */
interface SkillToolInput {
    readonly name: string;
}

/** load 输出：生效副本 SKILL.md 全文（`domain` 是实际命中域）。 */
interface SkillToolLoadOutput {
    readonly action: "load";
    readonly name: string;
    readonly domain: "global" | "project";
    /** 当前项目 id（项目域技能引用定位用）。 */
    readonly projectId: string;
    readonly path: string;
    readonly content: string;
    readonly version: string | null;
    /** 超出输出上限时截断。 */
    readonly truncated: boolean;
    /** 本请求提示词已含该技能全文（$ 引用或先前 load）→ content 为短提示。 */
    readonly alreadyReferenced?: boolean;
}

/** load 已在提示词中时的短提示（与 $ 引用的 alreadyReferenced 同语义）。 */
const SKILL_LOAD_SEEN_TIP = "该技能 SKILL.md 全文已在本请求提示词中（$ 引用或先前 load），无需重复装载。";

export class SkillTool extends BaseManager implements Tool<SkillToolInput, SkillToolLoadOutput, SkillToolContext> {
    protected readonly row = "skillTool";

    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get skillsService() { return this.container.get("skillsService"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get skillManager() { return this.container.get("skillManager"); }

    readonly definition: ToolDefinition = {
        name: SKILL_TOOL_NAME,
        description: (input: ToolDescriptionInput) => {
            const usable = (input.effectiveSkills ?? []).filter((s) => s.effective);
            let availableSkills = "（暂无可用技能）";
            if (usable.length > 0) {
                availableSkills = usable.map((s) => {
                    const display = s.displayName ?? s.name;
                    const desc = s.description?.trim() ?? "";
                    const idSuffix = display !== s.name ? `（${s.name}）` : "";
                    return `- ${display}${idSuffix}${desc === "" ? "" : `：${desc}`}`;
                }).join("\n");
            }
            return `装载技能（Skills）。技能是可复用的提示词包（SKILL.md），本工具只做一件事：按名装载生效副本的 SKILL.md 全文。

    当前可用技能（装配期快照，回合内变更不即时反映）：
    ${availableSkills}

    参数：name——技能展示名或身份 name（展示名未命中时按 name 匹配）。

    注意：技能的读取、新建、修改、删除一律用通用文件工具直接操作 meta/skills/ 目录（见 write 的命名约定）；本工具不再提供读写动作。`;
        },
        inputSchema: {
            type: "object",
            properties: { name: { type: "string", minLength: 1, description: "技能展示名或身份 name；优先按展示名精确匹配，未命中再按 name 匹配" } },
            required: ["name"],
        },
        outputSchema: {
            type: "object",
            properties: {
                action: { const: "load" },
                name: { type: "string" },
                domain: { type: "string", enum: ["global", "project"] },
                projectId: { type: "string" },
                path: { type: "string" },
                content: { type: "string" },
                version: { type: ["string", "null"] },
                truncated: { type: "boolean" },
                alreadyReferenced: { type: "boolean" },
            },
            required: ["action", "name", "domain", "projectId", "path", "content", "version", "truncated"],
        },
    };

    run(input: SkillToolInput, ctx: SkillToolContext) {
        return InFlightRequest.completed(this.executeSkill(input, ctx));
    }

    // nm-style: keep-public — 工具的执行体：run 只负责把它包成在途请求，两者是同一个工具的两半，不是可内联的转手。
    private async executeSkill(input: SkillToolInput, ctx: SkillToolContext): Promise<Result<SkillToolLoadOutput, AppError>> {
        const skillsResult = ToolWiring.requireContext(ctx.skills, SKILL_TOOL_NAME, "skill 工具未装配 skills 上下文（当前运行时未注入技能服务）");
        if (!skillsResult.ok) {
            return Result.err(skillsResult.error);
        }
        const skills = skillsResult.value;
        const effective = await this.skillManager.queryValidSkillByProjectId(ctx.session.projectId);
        if (!effective.ok) {
            return Result.err(effective.error);
        }
        const resolved = EffectiveSkillsCalculator.resolveRef(effective.value, input.name);
        if (resolved.name == null) {
            return Result.err(new AppError("SKILL_NOT_FOUND", { descriptor: { key: "error.skill.not_found", params: { skill_name: input.name } }, skillName: input.name }));
        }
        const skillId = resolved.name;
        const entry = effective.value.find((s) => s.name === skillId);
        // nm-style: keep-branch — 生效技能清单缺少条目时提前返回，后续读取主体保持平铺。
        if (entry == null) {
            return Result.err(new AppError("SKILL_NOT_FOUND", { descriptor: { key: "error.skill.not_found", params: { skill_name: input.name } }, skillName: input.name }));
        }
        let location: SkillLocationFilter;
        if (entry.domain === "project") {
            location = { domain: "project", projectId: ctx.session.projectId, name: skillId };
        } else {
            location = { domain: "global", name: skillId };
        }
        const found = await this.skillsService.queryByLocation(location);
        if (!found.ok) {
            return Result.err(found.error);
        }
        const skill = found.value[0];
        if (skill == null || skill.source == null) {
            return Result.err(new AppError("SKILL_NOT_FOUND", { descriptor: { key: "error.skill.not_found", params: { skill_name: input.name } }, skillName: input.name }));
        }
        if (skills.referencedNames?.has(skillId)) {
            return Result.ok({
                action: "load",
                name: skillId,
                domain: skill.domain,
                projectId: ctx.session.projectId,
                path: SKILL_ENTRY_FILE,
                content: SKILL_LOAD_SEEN_TIP,
                version: skill.version,
                truncated: false,
                alreadyReferenced: true,
            });
        }
        const { content, truncated } = SkillTruncationCalculator.deriveLoad(skill.source);
        return Result.ok({
            action: "load",
            name: skillId,
            domain: skill.domain,
            projectId: ctx.session.projectId,
            path: SKILL_ENTRY_FILE,
            content,
            version: skill.version,
            truncated,
        });
    }
}
