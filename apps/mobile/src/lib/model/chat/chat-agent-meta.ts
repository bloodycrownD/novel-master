/**
 * Chat header meta: current agent name + resolved model label (PRD D4)。
 *
 * source 用于区分 agent 来源（会话级引用）。
 * modelSource 用于区分生效模型来源（agent pin / 会话）。
 *
 * 项目智能体已下线：会话始终独立持有 agentId（必填），
 * 可选 modelId 覆盖 agent pin。meta 这里只把 core 的解析结果翻译成 UI 标签。
 */

/**
 * modelSource 与 desktop `PromptAgentMetaResponse.modelSource` 同语义
 * （不含 desktop 独有的 'cli'）：
 * agent 自带 pin 压制 → 否则跟随会话配置。
 */
export type ChatAgentModelSource = 'agent-pin' | 'session';

export interface ChatAgentMeta {
    readonly source: 'session' | 'none';
    readonly agentId: string | undefined;
    readonly agentName: string;
    readonly modelLabel: string;
    /** Full prompt token label（core 单源拼装，e.g. `gemma = 24k / 128k (19%)`、`远程 = 24k / 128k (19%)`、`gpt ≈ 2.3k tokens`）. */
    readonly tokenLabel: string;
    /** Agent has dedicated model pin (no workspace suffix). */
    readonly hasDedicatedModel: boolean;
    /** 生效模型来源（agent pin → 会话）。 */
    readonly modelSource: ChatAgentModelSource;
}
