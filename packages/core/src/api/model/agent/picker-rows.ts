/**
 * Agent 选择器行数据（`AgentPickerRows.from(agents)` 的纯派生形状；两端口
 * desktop 选择器与 mobile 列表同构）。
 *
 * @module api/model/agent/picker-rows
 */

import type { Agent } from "./agent.js";

/** 选择器单行：agentId 为身份（文件名），label 为展示名（空名回退 id）。 */
export type AgentPickerRow = {
    readonly agentId: string;
    readonly label: string;
};

/** 从合并后的 Agent 清单派生选择器行（只保留 valid 且非 subagent 的条目）。 */
export const AgentPickerRows = {
    from(agents: readonly Agent[]): AgentPickerRow[] {
        const rows: AgentPickerRow[] = [];
        for (const agent of agents) {
            if (!agent.valid || agent.definition == null) {
                continue;
            }
            if (agent.definition.mode === "subagent") {
                continue;
            }
            rows.push({ agentId: agent.id, label: agent.definition.name.trim() || agent.id });
        }
        return rows;
    },
} as const;
