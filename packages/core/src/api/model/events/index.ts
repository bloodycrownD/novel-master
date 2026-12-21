/**
 * 事件域契约出口（`@novel-master/core/model/events`）：agent run / 流式 /
 * step 提交 / 子会话创建 / 项目与会话增删的域常量与 payload 类型（layer-exports-plan
 * §3.2 events 行）。事件总线的类型（EventBus / EventSubscription）也住本域；
 * 总线实现 SimpleEventBus 走 `@novel-master/core/common`。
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
    EVENT_PROJECT_CREATE,
    EVENT_PROJECT_COPY,
    EVENT_PROJECT_DELETE,
    EVENT_VFS_IMPORT_STARTED,
    EVENT_VFS_IMPORT_FINISHED,
    EVENT_VFS_EXPORT_STARTED,
    EVENT_VFS_EXPORT_FINISHED,
    EVENT_SESSION_CREATE,
    EVENT_SESSION_COPY,
    EVENT_SESSION_DELETE,
    EVENT_SESSION_RENAME,
} from "./event-types.js";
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
    ProjectCreatePayload,
    ProjectCopyPayload,
    ProjectDeletePayload,
    SessionRef,
    SessionCreatePayload,
    SessionCopyPayload,
    SessionDeletePayload,
    SessionRenamePayload,
    VfsTransferPayload,
} from "./event-types.js";
export type { EventPayloadMap } from "./event-payload-map.js";
export type { EventBus, EventSubscription } from "./event-bus.js";
