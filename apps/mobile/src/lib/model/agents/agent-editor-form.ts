/**
 * Agent 编辑器表单的数据契约（表单字段形状与枚举值）。
 * 纯类型：无函数。编辑器行为逻辑见 `@/lib/logic/agents/agent-editor-state`。
 */
import type { AgentDefinition, AgentMode } from "@novel-master/core/model/agent";
import type { DynamicPromptBlock, EditorPersistPromptBlock } from "@novel-master/core/model/prompt";

export type ToolsMode = "default" | "allow" | "deny";

/** 智能体作用域：直接用核心的 {@link AgentDefinition}["mode"]，这里只转出。 */
export type {AgentMode};

/** Agent 编辑器表单（三区 layout，非扁平 prompts）。 */
export type AgentEditorFormInput = {
    name: string;
    /** 暴露范围（与域 {@link AgentDefinition}["mode"] 对应；缺省按 "all" 解释）。 */
    mode: AgentMode;
    maxSteps: string;
    modelEnabled: boolean;
    providerId: string;
    savedModelId: string;
    toolsMode: ToolsMode;
    toolsSelected: readonly string[];
    systemEnabled: boolean;
    systemContent: string;
    /** 持久区卡片的展开开关（纯编辑器状态）：关着时保存不写这一区的块；布局上没有开关，有块就拼。 */
    persistEnabled: boolean;
    /** 动态区卡片的展开开关（纯编辑器状态）：同 persistEnabled。 */
    dynamicEnabled: boolean;
    /** 常驻工作区开关（与域 `prompts.workplace` 的 true 对应；没有可配置的确认语）。 */
    workplaceEnabled: boolean;
    /** 自定义附加信息开关（与域 `prompts.customAttach` 对应）。 */
    customAttachEnabled?: boolean;
    /** 自定义附加信息文本（开但 trim 空时静默省略，不阻断保存）。 */
    customAttachText?: string;
    /** 人类可读的 agent 描述（与域 `description` 对应；多行文本，空则 omit）。 */
    description?: string;
    persist: readonly EditorPersistPromptBlock[];
    dynamic: readonly DynamicPromptBlock[];
};
