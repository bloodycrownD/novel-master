/**
 * 会话仓储端口。
 *
 * @module domain/repo/session/session.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Session, SessionCopyStatus } from "@/api/model/session/session.js";

/**
 * 会话一行的可改字段：没给的不动。
 * title 与 agentConfigJson 是会话活动，写的时候带 updatedAtMs；composerDraftJson 是高频草稿写，不碰活动时间。
 * copyStatus 给 null 是清复制态（copy_status / copy_source_session_id / copy_source_seq 三列一起归 NULL）。
 */
export interface SessionChanges {
    title?: string;
    agentConfigJson?: string | null;
    composerDraftJson?: string | null;
    copyStatus?: SessionCopyStatus | null;
    updatedAtMs?: number;
}

/** `chat_session` 表的读写。 */
export interface SessionPort {
    /**
     * 只返回 `parent_session_id IS NULL` 的顶层会话；子会话用
     * {@link listByParentSession} 自行 BFS。
     */
    listByProject(projectId: string): Promise<Result<Session[], AppError>>;

    /** 按父会话查子会话（子 agent 会话）；不含主会话。 */
    listByParentSession(parentSessionId: string): Promise<Result<Session[], AppError>>;

    /** 这几个项目的全部会话（含子会话、含已标记删除行）；purge 枚举、fork 标题编号与项目删除用。 */
    listAllByProject(projectIds: readonly string[]): Promise<Result<Session[], AppError>>;

    /** 按父会话查子会话，不过滤已标记删除行；删除守卫的子孙树展开用。 */
    listAllByParentSession(parentSessionId: string): Promise<Result<Session[], AppError>>;

    findById(id: string): Promise<Result<Session | null, AppError>>;

    /** 在用（未标记删除）的那一行；不存在或已标记删除都是 null。 */
    findAliveById(id: string): Promise<Result<Session | null, AppError>>;

    /** agentConfigJson 给了就随行写进去。 */
    insert(session: Session, agentConfigJson?: string | null): Promise<Result<void, AppError>>;

    /** 见 {@link SessionChanges}；返回是否写到行。 */
    update(id: string, changes: SessionChanges): Promise<Result<boolean, AppError>>;

    delete(id: string): Promise<Result<boolean, AppError>>;

    deleteByProject(projectId: string): Promise<Result<void, AppError>>;

    /** 这些 id 里仍在用（未标记删除）的行数。 */
    countAlive(ids: readonly string[]): Promise<Result<number, AppError>>;

    /** 该会话是否已标记删除；会话不存在时为 false。 */
    isDeleted(id: string): Promise<Result<boolean, AppError>>;

    /** 标记删除：置 `deleted_at_ms`，已在用的行不动；返回标记到的行数。 */
    markDeleted(ids: readonly string[], deletedAtMs: number): Promise<Result<number, AppError>>;

    /** 全部已标记删除、待清理的会话（含子会话）。 */
    listDeleted(): Promise<Result<Session[], AppError>>;

    /**
     * 全部在用会话的窄投影（id + projectId，不含软删行）。
     *
     * checkpoint-backfill 维护任务的会话枚举面：purge 队列成员（软删会话）不补点——
     * 这些会话等手动清理真删，补点白做。
     */
    listAlive(): Promise<Result<ReadonlyArray<{ id: string; projectId: string }>, AppError>>;

    /** 处于给定复制状态（'copying' / 'failed'）的会话。 */
    listByCopyStatus(status: SessionCopyStatus): Promise<Result<Session[], AppError>>;

    /** 读取 `composer_draft_json` 原始 JSON；未设置时为 null。 */
    getComposerDraftJson(id: string): Promise<Result<string | null, AppError>>;

    /**
     * 读取 `agent_config_json` 列的原始 JSON；未设置时为 null。
     *
     * 不进 `Session` 主模型，调用方需自行反序列化成 SessionAgentConfig。
     */
    getSessionAgentConfig(id: string): Promise<Result<string | null, AppError>>;
}
