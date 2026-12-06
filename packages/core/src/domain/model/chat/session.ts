/**
 * Chat session model.
 *
 * @module domain/model/chat/session
 */

/** 异步复制状态：`copying` = 复制进行中，`failed` = 复制失败。 */
export type ChatSessionCopyStatus = "copying" | "failed";

/** A conversation session within a project. */
export interface ChatSession {
    readonly id: string;
    readonly projectId: string;
    readonly title: string | null;
    /**
   * 父 session id；主会话为 null，子 agent 会话指向派生它的主会话。
   *
   * 见 SPEC agent-subagent：子 session 只用于落消息历史，VFS 不独立建 scope。
   */
    readonly parentSessionId: string | null;
    readonly createdAtMs: number;
    readonly updatedAtMs: number;
    /** 软删除标记；null = 在用（与 chat_project.deleted_at_ms 同义）。 */
    readonly deletedAtMs: number | null;
    /** 异步复制状态；null = 普通会话。 */
    readonly copyStatus: ChatSessionCopyStatus | null;
    /** 占位会话的来源会话 id；仅 copyStatus 非空时有意义。 */
    readonly copySourceSessionId: string | null;
    /** 复制边界：只复制来源 seq <= 该值的消息。 */
    readonly copySourceSeq: number | null;
}
