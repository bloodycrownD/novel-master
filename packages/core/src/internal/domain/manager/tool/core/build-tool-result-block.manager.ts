/**
 * 工具结果块拼装（ToolResultBlock）：把一次工具调用结果转成持久化的
 * `tool_result` 块——成功时格式化模型文本、生成界面摘要并透传 meta，失败时
 * 生成 `Error:` 文案与摘要。
 */

import { Guards } from "@/api/common/util/guards.js";
import { AppErrorOps } from "@/api/common/errors/app-error.js";
import type { ToolResultBlock as ChatToolResultBlock } from "@/api/model/message/content-block.js";
import { SkillToolRefResolver } from "@/internal/domain/component/chat/skill-tool-ref-resolver.js";
import { ToolResultFormatter } from "@/internal/domain/component/tool/tool-result.formatter.js";
import type { ParallelToolOutcome } from "./tool-runner.manager.js";

// nm-style: keep-public — `packages/core/src/index.ts` 公开类型（barrel 在本片之外），且是 build 的入参契约。
export interface BuildToolResultBlockMeta {
    readonly toolName?: string;
    /** `task` 工具输出中的 `subagentSessionId`，透传到 `ToolResultBlock.meta.subagentSessionId`。 */
    readonly subagentSessionId?: string;
    /** `skill` project 域解析上下文（当前会话 projectId）；read 缺省域命中生效副本时补进 `meta.skillRef`。 */
    readonly skillProjectId?: string;
}

export const ToolResultBlock = {
    /** UI / legacy: explicit `ok` wins; otherwise infer from `Error:` prefix only. */
    resolveOk(block: ChatToolResultBlock): boolean {
        return typeof block.ok === "boolean" ? block.ok : !block.content.trimStart().startsWith("Error:");
    },

    /** Maps one parallel tool outcome to a block ready for session persistence. */
    // nm-style: keep-public — `index.ts` 公开导出（barrel 与 29 处测试在本片之外），生产侧唯一装配点 agent-runner 依赖其持久化契约。
    build(toolUseId: string, outcome: ParallelToolOutcome, meta?: BuildToolResultBlockMeta): ChatToolResultBlock {
        if (outcome.ok) {
            const toolName = meta?.toolName ?? "";
            const content = ToolResultFormatter.forLlm(toolName, outcome.output);
            const summary = ToolResultFormatter.summarize(toolName, outcome.output);
            // task 工具输出对象形如 { text, subagentSessionId }：透传 subagentSessionId 到 meta。
            const subagentOutput = outcome.output;
            const outputSubagentSessionId = Guards.isRecord(subagentOutput) && typeof subagentOutput.subagentSessionId === "string" ? subagentOutput.subagentSessionId : undefined;
            const subagentSessionId = outputSubagentSessionId ?? (typeof meta?.subagentSessionId === "string" && meta.subagentSessionId.length > 0 ? meta.subagentSessionId : undefined);
            // skill 成功输出携带实际 domain/name（read 缺省域命中生效副本也在这里）：自动检测透传到 meta.skillRef。
            const skillToolName = meta?.toolName;
            const skillRef = skillToolName == null ? undefined : SkillToolRefResolver.fromOutput(skillToolName, outcome.output, meta?.skillProjectId);

            // 子 agent 被用户中断：outcome.ok=true 但 output.stopped=true，tool-result 标 ok=false，meta 带 failureReason。
            if (Guards.isRecord(subagentOutput) && subagentOutput.stopped === true) {
                const rawReason = (outcome.output as { failureReason?: unknown }).failureReason;
                const failureReason = typeof rawReason === "string" ? rawReason : undefined;
                let stoppedMeta: { subagentSessionId?: string; failureReason?: string } | undefined;
                if (subagentSessionId != null) {
                    stoppedMeta = failureReason != null ? { subagentSessionId, failureReason } : { subagentSessionId };
                } else if (failureReason != null) {
                    stoppedMeta = { failureReason };
                }
                return {
                    type: "tool_result",
                    toolUseId,
                    ok: false,
                    content,
                    ...(stoppedMeta != null ? { meta: stoppedMeta } : {}),
                };
            }

            return {
                type: "tool_result",
                toolUseId,
                ok: true,
                content,
                ...(summary != null ? { summary } : {}),
                ...(subagentSessionId != null || skillRef != null
                    ? {
                            meta: {
                                ...(subagentSessionId != null ? { subagentSessionId } : {}),
                                ...(skillRef != null ? { skillRef } : {}),
                            },
                        }
                    : {}),
            };
        }

        // 取消（TOOL_CANCELLED）是控制流信号不是错误：块仍标 ok=false，但不产出 summary。
        const cancelled = AppErrorOps.is(outcome.error, "TOOL_CANCELLED");
        const content = ToolResultFormatter.error(outcome.error);
        const trimmed = content.trimStart();
        let summary: string | undefined;
        if (!cancelled && trimmed.startsWith("Error:")) {
            const msg = trimmed.slice("Error:".length).trimStart();
            summary = msg.length > 120 ? `${msg.slice(0, 117)}…` : msg;
        }
        return {
            type: "tool_result",
            toolUseId,
            ok: false,
            content,
            ...(summary != null ? { summary } : {}),
        };
    },
} as const;
