/**
 * Agent 选择器行数据（R1 `pickerRows` 服务成员的行契约；两端口形状一致：
 * desktop `agent.ts listPicker` 与 mobile `agents.service loadAgentRows`）。
 *
 * @module api/model/agent/picker-rows
 */

/** 选择器单行：agentId 为 registry 身份（文件名），label 为展示名（坏文件回退 id）。 */
export type AgentPickerRow = {
    readonly agentId: string;
    readonly label: string;
};
