/**
 * Agent 编辑器表单的数据契约（表单字段形状与枚举值）。
 * 纯类型：无函数。编辑器行为逻辑见 `@/lib/logic/agents/agent-editor-state`。
 */
import type { AgentDefinition } from "@novel-master/core/model/agent";
import type { DynamicPromptBlock, EditorPersistPromptBlock } from "@novel-master/core/model/prompt";

export type ToolsMode = "default" | "allow" | "deny";

/** 智能体作用域（与域 {@link AgentDefinition}["mode"] 对应）。 */
export type AgentMode = "primary" | "subagent" | "all";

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
    persistEnabled: boolean;
    dynamicEnabled: boolean;
    /** 常驻工作区开关（与域 `prompts.workplace` 对应）。 */
    workplaceEnabled: boolean;
    /** 常驻工作区助手确认语（开时默认取 core 的 DEFAULT_WORKPLACE_ASSISTANT_TEXT）。 */
    workplaceAssistantText: string;
    /** 自定义附加信息开关（与域 `prompts.customAttach` 对应）。 */
    customAttachEnabled?: boolean;
    /** 自定义附加信息文本（开但 trim 空时静默省略，不阻断保存）。 */
    customAttachText?: string;
    /** 技能能力总开关（与域 `prompts.skillsEnabled` 对应；缺省开）。 */
    skillsEnabled?: boolean;
    /** 技能索引前缀语（与域 `prompts.skillsPrefix` 对应；等于默认值时 omit）。 */
    skillsPrefixText?: string;
    /** 人类可读的 agent 描述（与域 `description` 对应；多行文本，空则 omit）。 */
    description?: string;
    persist: readonly EditorPersistPromptBlock[];
    dynamic: readonly DynamicPromptBlock[];
};
