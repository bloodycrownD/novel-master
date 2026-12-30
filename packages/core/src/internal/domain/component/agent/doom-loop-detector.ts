/**
 * 死循环检测：同一个工具带着逐字节相同的入参连续出现 {@link DoomLoopDetector.THRESHOLD} 次即判定。
 *
 * 不区分是不是同一步——一步并行发出三个相同的调用，和每步发一个、连发三步，都算。
 * 两个不同调用来回交替的形态不在这里检测，由 maxSteps 兜底。
 *
 * 检测是有状态的：一个实例服务一次 run，每个 step 调一次 `checkStep`，轨迹只留最近一个阈值长度。
 * 命中时返回 `Err`（载荷 `AppError`，key `AGENT_DOOM_LOOP`），runner 在边界抛出，
 * 由 run 收口转成 FAILED。
 *
 * @module domain/component/agent/doom-loop-detector
 */

import type { ContentBlock, ToolUseBlock } from "@/api/model/message/content-block.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";

/** 本模块唯一的失败载荷。 */
type DoomLoopError = AppError<"AGENT_DOOM_LOOP">;

/** 同名工具 + 逐字节相同的 JSON 输入视为「同一调用」。 */
function sameToolUse(a: ToolUseBlock, b: ToolUseBlock): boolean {
    return a.name === b.name && JSON.stringify(a.input) === JSON.stringify(b.input);
}

export class DoomLoopDetector {
    /** 连续相同调用达到该次数即判定死循环。 */
    static readonly THRESHOLD = 3;

    /** 已观测的 tool_use 轨迹；只保留最近一个阈值长度。 */
    private readonly trajectory: ToolUseBlock[] = [];

    /**
     * 检查一个 step 的全部内容块，命中即返回 `Err`（本方法不抛）。
     * nm-style: keep-public — 检测器实例状态（轨迹）的唯一 step 入口，内联会拆散状态机。
     */
    checkStep(blocks: readonly ContentBlock[]): Result<void, DoomLoopError> {
        this.trajectory.push(...blocks.filter((b): b is ToolUseBlock => b.type === "tool_use"));
        if (this.trajectory.length > DoomLoopDetector.THRESHOLD) {
            this.trajectory.splice(0, this.trajectory.length - DoomLoopDetector.THRESHOLD);
        }
        const first = this.trajectory[0];
        if (this.trajectory.length >= DoomLoopDetector.THRESHOLD && first != null && this.trajectory.every((toolUse) => sameToolUse(toolUse, first))) {
            return Result.err(new AppError("AGENT_DOOM_LOOP", { detail: `Doom loop: tool "${first.name}" invoked ${DoomLoopDetector.THRESHOLD} times with identical input` }));
        }
        return Result.ok(undefined);
    }
}
