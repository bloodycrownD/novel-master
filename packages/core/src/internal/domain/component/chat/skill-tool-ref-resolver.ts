/**
 * `skill` 工具卡片跳转三元组解析：输入侧从 tool_use 输入解析 domain + projectId + name，
 * 结果侧从成功结果的原始输出取域与名。
 *
 * @module domain/component/chat/skill-tool-ref-resolver
 */

import { Guards } from "@/api/common/util/guards.js";
import type { SkillToolRef } from "@/api/model/chat/skill-tool-ref.js";
import type { ToolResultBlock } from "@/api/model/message/content-block.js";

/** 与 `domain/tool/builtin/skill-tool.ts` 的注册名同字符串（四处同名字符串之一）。 */
export const SKILL_TOOL_NAME = "skill";

/** 输入里可解析出跳转三元组的 action（list 无目标技能，不产生跳转）。 */
export const REF_ACTIONS: ReadonlySet<string> = new Set(["load", "read", "write", "edit"]);

export const SkillToolRefResolver = {
    parseDomain(raw: unknown): "global" | "project" | undefined {
        return raw === "global" || raw === "project" ? raw : undefined;
    },

    parseName(raw: unknown): string | undefined {
        return typeof raw === "string" && raw.length > 0 ? raw : undefined;
    },

    /**
     * 从 tool_use 输入解析技能跳转三元组（供 UI 卡片「跳详情」门控使用）。
     *
     * - 仅 `skill` 处理；action 为 list、name 非非空字符串时返回 undefined，不抛错。
     * - domain 缺省：write/edit 补工具同款默认 `project`；load/read 缺省返回 undefined。
     * - `projectId` 仅 project 域携带（global 域剥离，避免误导跳转）。
     *
     * nm-style: keep-public — 输入侧跳转三元组判据（SKILL_TOOL_NAME 门控 / REF_ACTIONS 白名单 / load·read 缺省 / write·edit 补默认 project / global 剥 projectId）由本方法承载；唯一生产调用方 api/service/chat 的 chat-parts.service（跨端转出口）只透传结果，9 处测试逐判据钉死。
     */
    fromInput(toolName: string, input: Record<string, unknown> | null | undefined, projectId?: string): SkillToolRef | undefined {
        if (toolName !== SKILL_TOOL_NAME) return undefined;
        const action = input?.action;
        if (typeof action !== "string" || !REF_ACTIONS.has(action)) return undefined;
        const name = SkillToolRefResolver.parseName(input?.name);
        if (name == null) return undefined;
        // load 缺省读生效副本，实际命中域只有工具输出知道——返回 undefined 等结果侧；read 现由 schema 强制带域；write/edit 补工具同款默认 project。
        const domain = SkillToolRefResolver.parseDomain(input?.domain) ?? (action === "load" || action === "read" ? undefined : "project");
        if (domain == null) return undefined;
        return {
            domain,
            name,
            ...(domain === "project" && projectId != null ? { projectId } : {}),
        };
    },

    /**
     * 成功结果的原始输出 → 技能引用：只认 `skill` 工具、`result.ok`、value 为对象且
     * action / domain / name 合法；项目域带上输出里的 `projectId`。
     */
    fromBlock(block: ToolResultBlock): SkillToolRef | undefined {
        if (block.tool === SKILL_TOOL_NAME && block.result.ok && Guards.isRecord(block.result.value)) {
            const value = block.result.value;
            const action = value.action;
            const domain = SkillToolRefResolver.parseDomain(value.domain);
            const name = SkillToolRefResolver.parseName(value.name);
            if (typeof action === "string" && REF_ACTIONS.has(action) && domain != null && name != null) {
                const projectId = typeof value.projectId === "string" && value.projectId.length > 0 ? value.projectId : undefined;
                return domain === "project" && projectId != null ? { domain, name, projectId } : { domain, name };
            }
        }
        return undefined;
    },
} as const;
