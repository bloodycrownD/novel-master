/**
 * tool_result 块展示视图（ToolResultViews）：从块里的原始 Result 算成败、一行短话、
 * 给模型看的完整文本、子会话编号与技能跳转引用。
 *
 * @module api/model/chat/presentation/tool-result-view
 */

import { Guards } from "@/api/common/util/guards.js";
import type { SkillToolRef } from "@/api/model/chat/skill-tool-ref.js";
import type { ToolResultBlock } from "@/api/model/message/content-block.js";
import { SkillToolRefResolver } from "@/internal/domain/component/chat/skill-tool-ref-resolver.js";
import { ToolResultFormatter } from "@/internal/domain/component/tool/tool-result.formatter.js";

/** tool_result 块经 {@link ToolResultViews.from} 算出的展示字段。 */
export interface ToolResultView {
    readonly ok: boolean;
    readonly summary: string | undefined;
    readonly text: string;
    readonly subagentSessionId?: string;
    readonly skillRef?: SkillToolRef;
}

/**
 * tool_result 块展示视图操作族（三端单源）。
 */
export const ToolResultViews = {
    /**
     * tool_result 块 → 两端展示入口：成败、一行短话、给模型看的完整文本、
     * 子会话编号与技能跳转引用（按需才带）。
     *
     * 成败取 `result.ok`；`task` 成功但 `stopped === true`（用户停掉子代理）按失败展示，
     * 短话用 `failureReason`。给模型看的文本不受影响。
     */
    from(block: ToolResultBlock): ToolResultView {
        const value: unknown = block.result.ok ? block.result.value : undefined;
        const record = Guards.isRecord(value) ? value : undefined;
        const stoppedTask = block.tool === "task" && block.result.ok && record?.stopped === true;
        let summary = ToolResultFormatter.summarize(block);
        if (stoppedTask) {
            summary = typeof record?.failureReason === "string" ? record.failureReason : undefined;
        }
        const subagentSessionId = block.tool === "task" && typeof record?.subagentSessionId === "string" ? record.subagentSessionId : undefined;
        const skillRef = SkillToolRefResolver.fromBlock(block);
        return {
            ok: block.result.ok && !stoppedTask,
            summary,
            text: ToolResultFormatter.forLlm(block),
            ...(subagentSessionId != null ? { subagentSessionId } : {}),
            ...(skillRef != null ? { skillRef } : {}),
        };
    },
} as const;
