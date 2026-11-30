/**
 * Session application service port.
 *
 * @module service/chat/session.port
 */

import type { AppError } from "@/errors/app-error.js";
import type { Result } from "@/errors/either.js";
import type { ChatSession } from "@/domain/chat/model/session.js";
import type {
    SessionAgentConfig,
    SessionAgentConfigPatch,
} from "@/domain/chat/model/session-agent-config.js";

/** Session CRUD, template copy on create, and full copy. */
export interface SessionService {
    /**
   * 只返回 `parent_session_id IS NULL` 的顶层会话；子 session 用 repository 的
   * `listByParentSession` 自行 BFS。
   */
    listByProject(projectId: string): Promise<Result<ChatSession[], AppError>>;

    /** 某会话的直接子会话（子 agent 会话）；父会话不存在 → `CHAT_NOT_FOUND`。已标记删除的项目不过滤。 */
    listByParentSession(parentSessionId: string): Promise<Result<ChatSession[], AppError>>;

    get(id: string): Promise<Result<ChatSession, AppError>>;

    /** Creates session and copies project template VFS into session domain. */
    create(projectId: string, title?: string | null): Promise<Result<ChatSession, AppError>>;

    /**
   * 创建子 agent 会话（SPEC agent-subagent / P0-4）。
   *
   * 与 {@link create} 不同：**仅 insert**（带 `parentSessionId`），完全不碰 VFS 与
   * KKV——不调 `initializeSessionWorkspace`、不创建 child scope、不调 `copyVfsTree`、
   * 不复制项目模板，也不写默认 agent 配置。文件只有一个工作区（父 session VFS）：
   * 子 agent run 的 VFS 访问由 `runChildAgent` 装配期
   * `toolCtx.vfs = runtime.sessionVfs(projectId, parentSessionId)` 指向父 session
   * scope 实现；子会话自身的 rule_snapshot / file_cache 首次装配时写入（仅快照
   * 隔离，规则评估仍按父工作区）。
   *
   * 子 session delete 时 `deleteVfsPrefix(session:{pid}:{childId})` 是无害空操作
   * （child scope 根本没建过），不需 special-case。
   */
    createSubSession(
        parentSessionId: string,
        projectId: string,
        title?: string | null
    ): Promise<Result<ChatSession, AppError>>;

    rename(id: string, title: string): Promise<Result<ChatSession, AppError>>;

    /**
   * 批量软删除：事务内守卫（存在性 + 整树无 starting/running）通过后整树标记
   * `deleted_at_ms`，数据清理由 {@link purgeDeleted} 后台完成。整批成功或整批失败；
   * 任一会话仍在生成 → `SESSION_BUSY`（params.id 带第一个忙碌的会话 id）。
   */
    delete(ids: readonly string[]): Promise<Result<void, AppError>>;

    /**
   * 后台清理全部已软删的会话：每会话一个小事务，清空消息 / checkpoint /
   * session-fs / kkv / run_state / VFS 前缀 / workplace 会话 scope 后删行。
   * 返回清理掉的会话数；任一会话清理失败保留标记等下一轮，整体返回首个错误。
   */
    purgeDeleted(): Promise<Result<number, AppError>>;

    /**
   * 异步复制：校验来源（在用、非 copying/failed）后落一个 `copying` 占位会话
   * （带来源 id 与 `MAX(seq)` 边界），**不复制任何数据**；实际复制由
   * {@link resumeCopies} 后台分批完成。来源为占位（含 failed 半成品）→
   * `SESSION_COPYING`。
   */
    copy(id: string): Promise<Result<ChatSession, AppError>>;

    /**
   * 续做全部 `copying` 状态的异步复制占位（单飞）：每个占位从头重做（先清残留，
   * 再按 `copy_source_seq` 边界分批复制消息），来源已删 / 占位被连带硬删的任务
   * 改为清理收尾。任一任务失败该占位标 `failed`，不自动重试；整体返回首个错误。
   */
    resumeCopies(): Promise<Result<void, AppError>>;

    /**
   * Overwrites session VFS + worktree from project template;
   * clears session-fs data but not messages.
   *
   * 分层门面：树复制 / 事务 / GC 的权威在 {@link TemplatePullService}，
   * 会话存在性校验也只在那里做一次。
   */
    pullSessionTemplate(sessionId: string): Promise<Result<void, AppError>>;

    /**
   * 用当前 session 工作区（文件 + workplace 规则）整树覆盖 project 模板，
   * 后续新建会话与其它会话「从上级同步」都会拿到覆盖后的母本。
   */
    pushSessionTemplate(sessionId: string): Promise<Result<void, AppError>>;

    /** 读取 `composer_draft_json` 原始 JSON；未设置时为 null。 */
    getComposerDraftJson(id: string): Promise<Result<string | null, AppError>>;

    /**
   * 写入 `composer_draft_json`；`draftJson` 为 null 时清空列。
   * 不更新 `updated_at_ms`。
   */
    setComposerDraftJson(id: string, draftJson: string | null): Promise<Result<boolean, AppError>>;

    /**
   * 读取会话智能体配置；列 NULL 视为异常（migration 后不应存在 NULL），
   * 该不变量破坏保留 throw（`CHAT_INVALID_ARGUMENT`），提示运行迁移。
   */
    getSessionAgentConfig(id: string): Promise<Result<SessionAgentConfig, AppError>>;

    /**
   * partial overlay 更新会话智能体配置。
   *
   * 调用方只传要改的字段即可：`agentId` 可选（不传就保留），`modelId` 不传
   * 保持、传非空串覆盖、传 `null` 清除会话级 model 覆盖。service 内部会拿
   * 当前配置当基线 merge，merge 完再走 schema 校验（`agentId` 必填），最后
   * 序列化写库。返回 merge 之后的完整配置。
   */
    updateSessionAgentConfig(
        id: string,
        patch: SessionAgentConfigPatch
    ): Promise<Result<SessionAgentConfig, AppError>>;
}
