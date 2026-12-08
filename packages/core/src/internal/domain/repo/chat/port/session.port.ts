/**
 * Chat session repository port.
 *
 * @module domain/repo/chat/session.port
 */

import type { ChatSession } from "@/api/model/chat/session.js";

/** Persistence for `chat_session` rows. */
export interface SessionRepository {
    /**
   * 只返回 `parent_session_id IS NULL` 的顶层会话；子 session 用
   * {@link listByParentSession} 自行 BFS。
   */
    listByProject(projectId: string): Promise<ChatSession[]>;

    /** 按父 session 查子 session（子 agent 会话）；不含 parent_session_id IS NULL 的主会话。 */
    listByParentSession(parentSessionId: string): Promise<ChatSession[]>;

    /** 该项目全部会话（含子会话、含已标记删除行）；purge 枚举与 fork 标题编号用。 */
    listAllByProject(projectId: string): Promise<ChatSession[]>;

    /** 按父 session 查子 session，不过滤已标记删除行；删除守卫的子孙树展开用。 */
    listAllByParentSession(parentSessionId: string): Promise<ChatSession[]>;

    findById(id: string): Promise<ChatSession | null>;

    insert(session: ChatSession): Promise<void>;

    updateTitle(id: string, title: string, updatedAtMs: number): Promise<boolean>;

    delete(id: string): Promise<boolean>;

    deleteByProject(projectId: string): Promise<void>;

    /** 这些 id 里仍在用（未标记删除）的行数。 */
    countAlive(ids: readonly string[]): Promise<number>;

    /** 该会话是否已标记删除；会话不存在时为 false。 */
    isDeleted(id: string): Promise<boolean>;

    /** 标记删除：置 `deleted_at_ms`，已在用的行不动；返回标记到的行数。 */
    markDeleted(ids: readonly string[], deletedAtMs: number): Promise<number>;

    /** 全部已标记删除、待清理的会话（含子会话）。 */
    listDeleted(): Promise<ChatSession[]>;

    /**
   * 全部在用会话的窄投影（id + projectId，不含软删行）。
   *
   * checkpoint-backfill 维护任务的会话枚举面：purge 队列成员（软删会话）不补点——
   * 否则启动期先补点、purge-deleted 又清掉，幂等无害但白做。
   */
    listAlive(): Promise<ReadonlyArray<{ id: string; projectId: string }>>;

    /** 处于给定复制状态（'copying' / 'failed'）的会话。 */
    listByCopyStatus(status: ChatSession["copyStatus"]): Promise<ChatSession[]>;

    /** 写复制状态（'copying' / 'failed'）。 */
    setCopyStatus(id: string, status: NonNullable<ChatSession["copyStatus"]>): Promise<boolean>;

    /** 复制完成清复制态：copy_status / copy_source_session_id / copy_source_seq 三列一起归 NULL。 */
    clearCopyState(id: string): Promise<boolean>;

    /** 读取 `composer_draft_json` 原始 JSON；未设置时为 null。 */
    getComposerDraftJson(id: string): Promise<string | null>;

    /**
   * 写入 `composer_draft_json`；`draftJson` 为 null 时清空列。
   * 不更新 `updated_at_ms`（草稿高频写，不冒充会话列表活动时间）。
   */
    setComposerDraftJson(id: string, draftJson: string | null): Promise<boolean>;

    /**
   * 读取 `agent_config_json` 侧信道列原始 JSON；未设置时为 null。
   *
   * 不进 `ChatSession` 主模型，调用方需自行反序列化为 {@link SessionAgentConfig}。
   */
    getSessionAgentConfig(id: string): Promise<string | null>;

    /**
   * 写入 `agent_config_json` 侧信道列；`json` 为 null 时清空列。
   *
   * 与 `setComposerDraftJson` 不同：绑定切换是会话活动（语义比高频草稿写更重），
   * 因此同步更新 `updated_at_ms`。
   */
    setSessionAgentConfig(id: string, json: string | null, updatedAtMs: number): Promise<boolean>;

    /**
   * 触碰会话活动时间（append 事务内调用；只更新该行，子会话消息不冒泡到父会话）。
   */
    touchUpdatedAt(id: string, updatedAtMs: number): Promise<boolean>;
}
