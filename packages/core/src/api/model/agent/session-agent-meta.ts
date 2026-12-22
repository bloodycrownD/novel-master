/**
 * 会话当前使用的智能体与模型标签（聊天输入框上方那行信息的单源）。
 *
 * @module api/model/agent/session-agent-meta
 */

export type SessionAgentMeta = {
    /** 会话引用的智能体编号；智能体已被删除时为 null。 */
    readonly agentId: string | null;
    /** 智能体展示名；智能体已删除时为「未配置」占位文案。 */
    readonly agentName: string;
    /** 模型标签三态：未选 / 占位「模型不存在」（含已关闭）/ 服务商前缀真名。 */
    readonly modelLabel: string;
};
