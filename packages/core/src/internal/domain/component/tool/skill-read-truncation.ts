/**
 * `skill` load 的截断推导单源。
 *
 * WHY 独立文件：skill load 的截断管线与 vfs read **不同**（本模块走
 * `truncateLine` 逐行截到 2000 字符 + `capUtf8Bytes` 整行丢弃口径；
 * vfs read 走 `capUtf8BytesFill` 末行填满口径），推导逻辑独立成纯函数便于
 * 单元测试与语义隔离。
 *
 * 变更点 30 后唯一消费者：`skill-tool` 的 load 分支（read 动作随工具缩减
 * 退役，deriveRead 一并删除）。
 *
 * 纯函数性：输入（明文全文）确定 ⇒ 输出（content/truncated）确定，不读时钟、
 * 不读全局状态。
 *
 * @module domain/component/tool/skill-read-truncation
 */

import { ToolOutputLimits, TOOL_OUTPUT_MAX_LINES } from "./tool-output-limits.js";

/** skill load 的截断推导结果（load 无分页参数，从第 1 行起）。 */
interface SkillLoadTruncation {
    readonly content: string;
    readonly truncated: boolean;
}

export const SkillTruncation = {
    /**
   * 以明文全文推导 skill load 的截断结果。
   *
   * load 恒从第 1 行起、取 {@link TOOL_OUTPUT_MAX_LINES} 行（无 offset/limit
   * 入参），截断判定 = 字节预算命中 或 行数帽命中（`byteCapped.lines.length <
   * lines.length`）。load 输出**不带** totalLines/returnedLines（wire 侧
   * `ToolOutput.formatForLlm` 的 skill load 分支只吃 path/content/truncated/files），故这里也不返回。
   *
   * nm-style: keep-public — 本模块存在理由即「skill load 与 vfs read 是两条不同截断管线」（逐行 truncateLine + capUtf8Bytes 整行丢弃 vs capUtf8BytesFill 末行填满），口径边界由本方法承载；唯一生产调用方 skill-tool.manager 只消费推导结果，不拥有口径。
   */
    deriveLoad(plain: string): SkillLoadTruncation {
        const lines = plain.split("\n");
        const { slice } = ToolOutputLimits.sliceLinesFromOffset(lines, 1, TOOL_OUTPUT_MAX_LINES);
        const truncatedLines = slice.map((line) => ToolOutputLimits.truncateLine(line).line);
        const byteCapped = ToolOutputLimits.capUtf8Bytes(truncatedLines);
        return {
            content: byteCapped.lines.join("\n"),
            truncated: byteCapped.truncated || byteCapped.lines.length < lines.length,
        };
    },
} as const;
