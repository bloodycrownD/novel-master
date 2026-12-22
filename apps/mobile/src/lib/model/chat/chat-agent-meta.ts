/**
 * Chat header meta: current agent name + resolved model label (PRD D4)。
 *
 * 项目智能体已下线：会话始终独立持有 agentId（必填），
 * 可选 modelId 覆盖 agent pin。meta 这里只把 core 的解析结果翻译成 UI 标签。
 */

export interface ChatAgentMeta {
    /** 会话引用的智能体编号；智能体已被删除时为 null。 */
    readonly agentId: string | null;
    readonly agentName: string;
    readonly modelLabel: string;
    /** Full prompt token label（core 单源拼装，e.g. `gemma = 24k / 128k (19%)`、`远程 = 24k / 128k (19%)`、`gpt ≈ 2.3k tokens`）. */
    readonly tokenLabel: string;
}
