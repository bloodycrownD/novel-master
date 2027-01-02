/**
 * 一步流式行的运行环境：哪个会话、哪次运行、哪种协议。整步不变，不是状态；管理器的每个方法都连同状态一起收它。
 *
 * @module domain/model/agent/agent-stream-context
 */

import type { LlmProtocolKind } from "@/api/model/llm/index.js";

export interface AgentStreamContext {
    readonly sessionId: string;
    readonly projectId: string;
    readonly runId: string;
    readonly protocol: LlmProtocolKind;
}
