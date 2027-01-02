/**
 * Built-in event names and payload types for the process event bus.
 *
 * @module domain/model/events/event-types
 */

import type {Session} from "@/api/model/session/session.js";
import type {AgentRunResult} from "@/api/model/agent/agent-run-result.js";

/** User-configurable and lifecycle event type strings. */
export const EVENT_AGENT_RUN_STARTED = "agent.run.started" as const;
export const EVENT_AGENT_RUN_FINISHED = "agent.run.finished" as const;
export const EVENT_AGENT_RUN_FAILED = "agent.run.failed" as const;
export const EVENT_AGENT_STREAM_TEXT_DELTA = "agent.stream.text-delta" as const;
export const EVENT_AGENT_STREAM_THINKING_DELTA = "agent.stream.thinking-delta" as const;
/** Streamed tool_use block before tool_result is persisted. */
export const EVENT_AGENT_STREAM_TOOL_USE = "agent.stream.tool-use" as const;
/** 流中 token usage（run 级累计 completionTokens；流中透传与 step done 补发共用）。 */
export const EVENT_AGENT_STREAM_USAGE = "agent.stream.usage" as const;
/** One agent loop step persisted (assistant turn or tool_result user turn). */
export const EVENT_AGENT_STEP_COMMITTED = "agent.step.committed" as const;
/** 子 agent 会话创建：task 工具执行中即可点击进入子会话浏览。 */
export const EVENT_SUBAGENT_CHILD_SESSION_CREATED = "subagent.child-session.created" as const;
/**
 * 项目、会话的增删复制事件：一个领域一簇，名字是「领域:动作」，和 api/service 下对外的方法一一对应。
 * 由服务层在管理器返回成功之后发布（管理器只返回事实，不碰事件总线）；动作在发布时已经提交。
 */
export const EVENT_PROJECT_CREATE = "PROJECT:CREATE" as const;
export const EVENT_PROJECT_COPY = "PROJECT:COPY" as const;
export const EVENT_PROJECT_DELETE = "PROJECT:DELETE" as const;
export const EVENT_SESSION_CREATE = "SESSION:CREATE" as const;
export const EVENT_SESSION_DELETE = "SESSION:DELETE" as const;
export const EVENT_SESSION_RENAME = "SESSION:RENAME" as const;
/**
 * 文件树导入导出的开始 / 结束事件：导入导出耗时明显，界面靠它们显示全局加载条，
 * 不必在发起处等 promise。开始发于真正动手之前，结束发于成功、失败之后的 finally。
 */
export const EVENT_VFS_IMPORT_STARTED = "VFS:IMPORT_STARTED" as const;
export const EVENT_VFS_IMPORT_FINISHED = "VFS:IMPORT_FINISHED" as const;
export const EVENT_VFS_EXPORT_STARTED = "VFS:EXPORT_STARTED" as const;
export const EVENT_VFS_EXPORT_FINISHED = "VFS:EXPORT_FINISHED" as const;

export interface AgentRunStartedPayload {
    readonly sessionId: string;
    readonly projectId: string;
    readonly runId: string;
}

export interface AgentRunFinishedPayload {
    readonly sessionId: string;
    readonly projectId: string;
    readonly runId: string;
    /** 运行怎么收场，同 AgentRunResult.stop。 */
    readonly stop: AgentRunResult["stop"];
    /** 本次 run 内是否曾突变 session VFS（任意 tool 轮） */
    readonly vfsMutated?: boolean;
}

export interface AgentRunFailedPayload {
    readonly sessionId: string;
    readonly projectId: string;
    readonly runId: string;
    readonly error: string;
}

/** 前奏期取消的终态事件：运行器还没起来，runId 为空、没有 VFS 改动。 */
export class PreludeRunFinishedEvent implements AgentRunFinishedPayload {
    readonly runId = "";
    readonly stop = "cancelled";
    readonly vfsMutated = false;
    readonly sessionId: string;
    readonly projectId: string;

    constructor(session: Session) {
        this.sessionId = session.id;
        this.projectId = session.projectId;
    }
}

/** 运行器还没起步时一轮运行失败的终态事件：runId 为空，错误取一句话。 */
export class TurnRunFailedEvent implements AgentRunFailedPayload {
    readonly runId = "";
    readonly sessionId: string;
    readonly projectId: string;
    readonly error: string;

    constructor(session: Session, error: unknown) {
        this.sessionId = session.id;
        this.projectId = session.projectId;
        this.error = error instanceof Error ? error.message : String(error);
    }
}

export interface AgentStreamTextDeltaPayload {
    readonly sessionId: string;
    readonly runId: string;
    /** 这段增量属于第几个内容块（模型输出里的块位置）：正文和思考可能分成多块交错，界面按它归位。 */
    readonly blockIndex: number;
    readonly text: string;
}

export interface AgentStreamThinkingDeltaPayload {
    readonly sessionId: string;
    readonly runId: string;
    /** 同 AgentStreamTextDeltaPayload.blockIndex。 */
    readonly blockIndex: number;
    readonly text: string;
}

export interface AgentStreamToolUsePayload {
    readonly sessionId: string;
    readonly runId: string;
    /** 这个工具调用块在模型输出里的位置。 */
    readonly blockIndex: number;
    readonly id: string;
    readonly name: string;
    readonly input: Record<string, unknown>;
}

/**
 * 流中 token usage 事件载荷（字段名对齐 `MessageUsage` 输出侧实名）。
 *
 * `completionTokens` 恒为 **run 级累计值**（消费端零算术直接显示）：流中
 * 透传由 runner 把 step 口径累计换算（前序 step 终值基线 + 本 step 累计），
 * step done 补发则直接带并基线后的终值。`source` 恒为 `"usage"`——
 * heuristic 兜底是消费端本地估算，不经事件总线。
 */
export interface AgentStreamUsagePayload {
    readonly sessionId: string;
    readonly runId: string;
    readonly completionTokens: number;
    readonly source: "usage";
}

export type AgentStepCommittedPhase = "assistant" | "tool_results";

export interface AgentStepCommittedPayload {
    readonly sessionId: string;
    readonly projectId: string;
    readonly runId: string;
    readonly phase: AgentStepCommittedPhase;
    /** 仅 phase === 'assistant' 时存在：本条落库 assistant 消息 id（宿主 DB 接管直接配对用）。 */
    readonly messageId?: string;
    /** 仅 phase === 'tool_results' 时存在；本轮是否突变 session VFS */
    readonly vfsMutated?: boolean;
}

export interface SubagentChildSessionCreatedPayload {
    readonly parentSessionId: string;
    readonly projectId: string;
    readonly childSessionId: string;
    /** 子会话标题（来自 task 工具入参 description 或 prompt 前 40 字）；供 UI 按 title 匹配 pending tool_use。 */
    readonly title: string;
}

export interface ProjectCreatePayload {
    readonly projectId: string;
}

/** 导入导出事件的 path：导入是目标目录 / 文件，导出是 baseDirectory 或首个路径。 */
export interface VfsTransferPayload {
    readonly path: string;
}

/** PROJECT:COPY 的 projectId 是副本，sourceProjectId 是被复制的那个。 */
export interface ProjectCopyPayload {
    readonly projectId: string;
    readonly sourceProjectId: string;
}

export interface ProjectDeletePayload {
    /** 本次标记删除的项目 id（去重后的入参清单）。 */
    readonly projectIds: readonly string[];
    /** 项目下全部会话 id（含子会话、含已软删行），供消费端逐个清内存缓存。 */
    readonly sessionIds: readonly string[];
}

/** 一个会话的归属定位（事件载荷用的名字）：项目 + 会话。 */
export interface SessionRef {
    readonly projectId: string;
    readonly sessionId: string;
}

export type SessionCreatePayload = SessionRef;

export interface SessionDeletePayload {
    /** 本次标记删除的全部会话（入参那几个加上它们下面的子会话）。 */
    readonly sessions: readonly SessionRef[];
}

export interface SessionRenamePayload extends SessionRef {
    readonly title: string;
}
