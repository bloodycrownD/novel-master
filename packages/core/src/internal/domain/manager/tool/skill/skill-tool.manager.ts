/**
 * `skill` 工具：只保留 load 一个动作，按技能名（展示名或身份 name）装载生效副本的
 * SKILL.md 全文，并附上附属文件清单。
 *
 * 工具内部经 `ctx.skills` 调 SkillService 读取，不直接接触 vfs；name 缺失由
 * inputSchema 拦下，失败走 Result 交还给 ToolRunner 统一处理。若本请求提示词
 * 已经注入过该技能全文（`referencedNames`），返回短提示代替正文。
 */
import { z } from "zod";

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { EffectiveSkillsCalculator } from "@/internal/domain/component/effective-skills/effective-skills.calculator.js";
import { SKILL_ENTRY_FILE } from "@/api/model/skills/skill-entry-file.js";
import type { SkillQueryParams } from "@/api/model/skills/skill.js";
import { SKILL_TOOL_NAME, type Tool } from "@/internal/domain/manager/tool/core/tool.manager.js";
import type { BuiltinToolContext } from "../core/builtin-tool-context.manager.js";
import { SkillTruncationCalculator } from "../../../component/tool/skill-truncation.calculator.js";
import { ToolWiring } from "../../../component/tool/tool-wiring-guard.js";

/** `skill` 工具输入：只有技能名。 */
interface SkillToolInput {
    readonly name: string;
}

/** load 输出：生效副本 SKILL.md 全文 + 附属文件清单（`domain` 是实际命中域）。 */
interface SkillToolLoadOutput {
    readonly action: "load";
    readonly name: string;
    readonly domain: "global" | "project";
    readonly path: string;
    readonly content: string;
    readonly version: number;
    /** 附属文件相对路径（不含 SKILL.md，字典序）；alreadyReferenced 时为空。 */
    readonly files: readonly string[];
    /** 超出输出上限时截断。 */
    readonly truncated: boolean;
    /** 本请求提示词已含该技能全文（$ 引用或先前 load）→ content 为短提示。 */
    readonly alreadyReferenced?: boolean;
}

/** load 已在提示词中时的短提示（与 $ 引用的 alreadyReferenced 同语义）。 */
const SKILL_LOAD_SEEN_TIP = "该技能 SKILL.md 全文已在本请求提示词中（$ 引用或先前 load），无需重复装载；附属文件可用 read 按需读取。";

/** 静态 `skill` 工具实例：load 读生效副本，name 先按展示名再按身份 name 匹配。 */
export const skillTool: Tool<SkillToolInput, SkillToolLoadOutput, BuiltinToolContext> = {
    name: SKILL_TOOL_NAME,
    description: (ctx) => {
        const usable = (ctx.skills?.effective ?? []).filter((s) => s.effective);
        let availableSkills = "（暂无可用技能）";
        if (usable.length > 0) {
            availableSkills = usable.map((s) => {
                const display = s.displayName ?? s.name;
                const desc = s.description?.trim() ?? "";
                const idSuffix = display !== s.name ? `（${s.name}）` : "";
                return `- ${display}${idSuffix}${desc === "" ? "" : `：${desc}`}`;
            }).join("\n");
        }
        return `装载技能（Skills）。技能是可复用的提示词包（SKILL.md + 附属文件），本工具只做一件事：按名装载生效副本的 SKILL.md 全文并附附属文件清单。

当前可用技能（装配期快照，回合内变更不即时反映）：
${availableSkills}

参数：name——技能展示名或身份 name（展示名未命中时按 name 匹配）。

注意：技能的读取、新建、修改、删除一律用通用文件工具直接操作 meta/skills/ 目录（见 write 的命名约定）；本工具不再提供读写动作。`;
    },
    inputSchema: z.object({
        name: z.string().min(1).describe("技能展示名或身份 name；优先按展示名精确匹配，未命中再按 name 匹配"),
    }),
    outputSchema: z.object({
        action: z.literal("load"),
        name: z.string(),
        domain: z.enum(["global", "project"]),
        path: z.string(),
        content: z.string(),
        version: z.number(),
        files: z.array(z.string()),
        truncated: z.boolean(),
        alreadyReferenced: z.boolean().optional(),
    }),
    async run(input, ctx): Promise<Result<SkillToolLoadOutput, AppError>> {
        const skillsResult = ToolWiring.requireContext(ctx.skills, SKILL_TOOL_NAME, "skill 工具未装配 skills 上下文（当前运行时未注入技能服务）");
        if (!skillsResult.ok) {
            return Result.err(skillsResult.error);
        }
        const skills = skillsResult.value;
        const resolved = EffectiveSkillsCalculator.resolveRef(skills.effective, input.name);
        if (resolved.name == null) {
            return Result.err(new AppError("SKILL_NOT_FOUND", { descriptor: { key: "error.skill.not_found", params: { skill_name: input.name } }, skillName: input.name }));
        }
        const skillId = resolved.name;
        const entry = skills.effective.find((s) => s.name === skillId);
        // nm-style: keep-branch — 生效技能清单缺少条目时提前返回，后续读取主体保持平铺。
        if (entry == null) {
            return Result.err(new AppError("SKILL_NOT_FOUND", { descriptor: { key: "error.skill.not_found", params: { skill_name: input.name } }, skillName: input.name }));
        }
        let query: SkillQueryParams;
        if (entry.domain === "project") {
            query = { domain: "project", projectId: skills.projectId, name: skillId };
        } else {
            query = { domain: "global", name: skillId };
        }
        const found = await skills.service.queryByParams(query).result;
        if (found.kind === "failed") {
            return Result.err(found.error);
        }
        if (found.kind === "cancelled" || found.kind === "replaced") {
            return Result.err(new AppError("TOOL_CANCELLED", { toolName: SKILL_TOOL_NAME }));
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
                path: SKILL_ENTRY_FILE,
                content: SKILL_LOAD_SEEN_TIP,
                version: skill.version,
                files: [],
                truncated: false,
                alreadyReferenced: true,
            });
        }
        const { content, truncated } = SkillTruncationCalculator.deriveLoad(skill.source);
        const files = skill.files.filter((f) => f !== SKILL_ENTRY_FILE);
        return Result.ok({
            action: "load",
            name: skillId,
            domain: skill.domain,
            path: SKILL_ENTRY_FILE,
            content,
            version: skill.version,
            files,
            truncated,
        });
    },
};
