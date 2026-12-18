/**
 * 判定 tool_use 是否会改变 session 工作区可见 VFS 状态。
 *
 * @module domain/component/tool/tool-use-workspace-mutation-policy
 */

import { FileToolName, MUTATING_FILE_TOOL_NAMES } from "../../model/tool/file-tool-names.js";
import { FsCommandParser } from "../command/fs-command.parser.js";

export const ToolUseMutation = {
    /**
     * 一轮并行 tool_use 中是否存在任一突变（单 tool_use 判据：突变名单命中即突变；fs 按 action 分类，checkpoint 无 action 保守视为突变）。
     * nm-style: keep-public — 突变判据（FileToolNames 突变名单 + FsCommandParser.action 分类矩阵）归 component 域；唯一生产调用方 agent-runner.manager 的 checkpoint 位只消费布尔读数，内联会把判据表搬进 manager。
     */
    any(toolUses: ReadonlyArray<{ name: string; input: Record<string, unknown> }>): boolean {
        return toolUses.some((tu) => {
            if (!MUTATING_FILE_TOOL_NAMES.has(tu.name as FileToolName)) {
                return false;
            }
            if (tu.name !== "fs") {
                return true; // write | edit
            }
            const action = typeof tu.input.action === "string" ? tu.input.action : "";
            // checkpoint 对无 action 保守视为突变；runner 路径串行化则视为非突变（见 fs-command）
            if (action === "") {
                return true;
            }
            return FsCommandParser.classify(tu.input).mutating;
        });
    },
} as const;
