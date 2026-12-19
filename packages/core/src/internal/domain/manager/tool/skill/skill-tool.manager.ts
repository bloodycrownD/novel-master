/**
 * `skill` 工具实现：只保留 load 一个动作（PRD `prd.md:119` 已决
 * 「不再有动作字段」）。
 *
 * 读取、编辑、写入、列清单四个动作已移除，管理页与智能体改用通用
 * 文件工具读写 `meta/skills/`（命名约定见 vfs-tools 的 write description 与
 * 技能索引前缀语）。工具内部经 `ctx.skills` 闭包调 {@link SkillService}，
 * **不直接持有 vfs**；name 缺失由 `inputSchema` 承担，失败经
 * {@link ToolRunner} 统一产出 `INVALID_ARGUMENT` + zod issue。
 *
 * 参数是技能名：先按展示名精确匹配、再按身份 name 匹配
 * （{@link EffectiveSkillsCalculator.resolveRef} 双名归一，归一目标 name）。
 * load 与 `$` 引用共享 seen：本请求提示词已注入过该技能全文时
 * （`ctx.skills.referencedNames`，统一存归一后的 name，agent-runner 每步
 * prepare 后回填）返回短提示，避免同一正文注入两遍。
 *
 * description 是 lambda（照 `subagent-tool` 先例）：从装配期预算好的
 * `ctx.skills.effective` 清单拼「可用技能」文案。求值时机 `ToolDefinitionsRegistry.fromRegistry`
 * 每 run 一次——回合内技能启停不即时反映，与 task 工具一致，有意行为。
 *
 * 所属包 `tool/skill`：skill 技能工具——技能加载。
 *
 * @module domain/manager/tool/skill/skill-tool
 */

import { z } from "zod";

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Outcome } from "@/api/common/errors/outcome.js";
import { EffectiveSkillsCalculator } from "@/internal/domain/component/effective-skills/effective-skills.calculator.js";
import type { SkillListItem } from "@/internal/domain/model/skills/skill-service-types.js";
import { SKILL_TOOL_NAME, type Tool } from "@/internal/domain/manager/tool/core/tool.manager.js";
import type { BuiltinToolContext } from "../core/builtin-tool-context.manager.js";
import { SkillTruncationCalculator } from "../../../component/tool/skill-truncation.calculator.js";
import { ToolWiring } from "../../../component/tool/tool-wiring-guard.js";

/** `skill` 工具输入：仅剩 load 一个动作，参数只有技能名。 */
export interface SkillToolInput {
    readonly name: string;
}

/** load 输出：生效副本 SKILL.md 全文 + 附属文件清单（`domain` 是解析后的实际命中域）。 */
export interface SkillToolLoadOutput {
    /** wire 形态标记：formatForLlm 的 load 分派依赖它（技能工具唯一动作）。 */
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

/**
 * 静态 `skill` 工具实例。
 *
 * 域语义：load 读生效副本（项目副本优先回落 global，由 SkillService 解析）；
 * name 先按展示名匹配再按身份 name 匹配，未命中统一报「技能不存在」。
 */
export const skillTool: Tool<SkillToolInput, SkillToolLoadOutput, BuiltinToolContext> = {
    name: SKILL_TOOL_NAME,
    description: (ctx) => {
        const usable = (ctx.skills?.effective ?? []).filter((s) => s.effective);
        const availableSkills = usable.length === 0 ? "（暂无可用技能）" : usable.map((s) => {
            const display = s.displayName ?? s.name;
            const desc = s.description != null && s.description.trim().length > 0 ? `：${s.description.trim()}` : "";
            const idSuffix = display !== s.name ? `（${s.name}）` : "";
            return `- ${display}${idSuffix}${desc}`;
        }).join("\n");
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
    /**
   * 已知失败走返回值通道（四期门⑦）：service `Result` 失败 `return r` 接力，tool-runner 框架级统一收口。
   */
    async run(input, ctx): Promise<Result<SkillToolLoadOutput, AppError>> {
        const skillsResult = ToolWiring.requireContext(ctx.skills, SKILL_TOOL_NAME, "skill 工具未装配 skills 上下文（当前运行时未注入技能服务）");
        if (!skillsResult.ok) {
            return Result.err(skillsResult.error);
        }
        const skills = skillsResult.value;
        const service = skills.service;
        const name = input.name;
        // 缺 name 已由 schema 的 `min(1)` 拦下并报给模型；这条分支只防御
        // 「schema 与本函数脱节」，不是给模型看的常规路径。
        if (name === undefined) {
            return Result.err(new AppError("TOOL_INVALID_ARGUMENT", { toolName: SKILL_TOOL_NAME, detail: "skill 内部校验不一致：schema 放行了缺 name 的调用" }));
        }
        // 双名归一：展示名 → name；seen 与后续读取全部用归一后的
        // 身份 name，与 $ 引用的归一键同键。未命中统一报「技能不存在」。
        const resolved = EffectiveSkillsCalculator.resolveRef(skills.effective, name);
        if (resolved.name == null) {
            return Result.err(new AppError("SKILL_NOT_FOUND", { descriptor: { key: "error.skill.not_found", params: { skill_name: name } }, skillName: name }));
        }
        const skillId = resolved.name;
        const result = await service.readSkillFile(undefined, skillId, undefined, skills.projectId);
        if (!result.ok) {
            return Result.err(result.error);
        }
        // seen 共享（方向 A）：本请求提示词已注入该技能全文（$ 引用）→ 短提示
        if (skills.referencedNames?.has(skillId)) {
            return Result.ok({
                action: "load",
                name: skillId,
                domain: result.value.domain,
                path: result.value.path,
                content: SKILL_LOAD_SEEN_TIP,
                version: result.value.version,
                files: [],
                truncated: false,
                alreadyReferenced: true,
            });
        }
        // 全文按输出上限截断（load 无分页参数；管理页/文件工具按需读全文）
        // —— 推导单源在 `domain/tool/logic/skill-read-truncation.ts`。
        const { content, truncated } = SkillTruncationCalculator.deriveLoad(result.value.content);
        // 附属文件清单（不含 SKILL.md）：按实际命中域列目录文件。
        // listSkills 走 Outcome 通道：取消按工具取消码回收（TOOL_CANCELLED 只作展示标签）；
        // 工具层用户停止（cancelled）与 checkpoint 抢占（replaced）同收敛为 TOOL_CANCELLED。
        const cancelledToToolErr = () => Result.err(new AppError("TOOL_CANCELLED", { toolName: SKILL_TOOL_NAME }));
        const list = Outcome.match<SkillListItem[], Result<SkillListItem[], AppError>>(await service.listSkills(result.value.domain === "global" ? "global" : { projectId: skills.projectId }), {
            completed: Result.ok,
            cancelled: cancelledToToolErr,
            replaced: cancelledToToolErr,
            failed: Result.err,
        });
        if (!list.ok) {
            return Result.err(list.error);
        }
        const files = list.value.find((entry) => entry.name === skillId)?.files.filter((f) => f !== "SKILL.md") ?? [];
        return Result.ok({
            action: "load",
            name: skillId,
            domain: result.value.domain,
            path: result.value.path,
            content,
            version: result.value.version,
            files,
            truncated,
        });
    },
};
