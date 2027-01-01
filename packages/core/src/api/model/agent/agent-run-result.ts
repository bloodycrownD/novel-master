import type {LlmChatResult} from "@/api/model/llm/index.js";

/**
 * 一次 agent 运行怎么收场，以及模型最后说了什么。出错走 `Result.err`，不在这里。
 */
export interface AgentRunResult {
    /** 模型自己说完 / 步数用尽 / 被用户按停。 */
    readonly stop: "completed" | "max_steps" | "cancelled";
    /** 最后一轮模型的回复；前奏期就被按停时没有。 */
    readonly last?: LlmChatResult;
}
