/**
 * 事件域契约出口（`@novel-master/core/model/events`）：agent run / 流式 /
 * step 提交 / 子会话创建的域常量与 payload 类型（layer-exports-plan §3.2
 * events 行）。事件总线机制件（SimpleEventBus / EventSubscription）走
 * `@novel-master/core/common`。
 *
 * @module api/model/events
 */

export {
    EVENT_AGENT_RUN_STARTED,
    EVENT_AGENT_RUN_FINISHED,
    EVENT_AGENT_RUN_FAILED,
    EVENT_AGENT_STREAM_TEXT_DELTA,
    EVENT_AGENT_STREAM_THINKING_DELTA,
    EVENT_AGENT_STREAM_TOOL_USE,
    EVENT_AGENT_STREAM_USAGE,
    EVENT_AGENT_STEP_COMMITTED,
    EVENT_SUBAGENT_CHILD_SESSION_CREATED,
} from "@/internal/domain/model/events/event-types.js";
export type {
    AgentRunStartedPayload,
    AgentRunFinishedPayload,
    AgentRunFailedPayload,
    AgentStreamTextDeltaPayload,
    AgentStreamThinkingDeltaPayload,
    AgentStreamToolUsePayload,
    AgentStreamUsagePayload,
    AgentStepCommittedPayload,
    AgentStepCommittedPhase,
    SubagentChildSessionCreatedPayload,
} from "@/internal/domain/model/events/event-types.js";
