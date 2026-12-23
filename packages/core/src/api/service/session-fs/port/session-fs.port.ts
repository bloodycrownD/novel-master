/**
 * Session file system service port (message rollback facade).
 *
 * @module api/service/session-fs/port/session-fs.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { RollbackOptions } from "@/internal/domain/manager/message-checkpoint/message-rollback.manager.js";

/**
 * Session-scoped rollback entry point (delegates to message checkpoint restore).
 */
export interface SessionFsService {
    /**
   * Restores the session workspace to the anchor message checkpoint tree (v2 forward-restore),
   * then deletes messages with `seq > anchor.seq` and tail checkpoints.
   *
   * Reconciles only paths in `tail checkpoint files ∪ target tree keys` — pre-anchor manual
   * VFS writes (FileEditor) stay unless a tail checkpoint touched the same path.
   * Anchor without its own checkpoint uses the nearest prior checkpoint tree (or empty baseline).
   *
   * 名字点明「files」：本门面只负责工作区/VFS 面（分层的稳定 API），消息截断与
   * 回滚计划装配的唯一实现住 manager 层（message-rollback.manager），本文件
   * 只给它一个窄切片 {@link MessageRollbackService}。
   */
    rollbackFilesToMessage(sessionId: string, projectId: string, messageId: string, options?: RollbackOptions): Promise<Result<void, AppError>>;

    /**
   * R20 回滚与批注草稿处理合并成员：核心在事务前自取锚点附件快照，回滚成功
   * 后按 mode 处理草稿存储（rewind 清空该会话草稿；undo-send 不清空、把锚点
   * 附件解析出的批注草稿加进去）；回滚失败时草稿一律不动。两端的界面投影
   * 恢复（输入框正文、状态条刷新）留两端。
   */
    rollbackWithDraft(params: { sessionId: string; projectId: string; messageId: string; mode: "rewind" | "undo-send"; options?: RollbackOptions }): Promise<Result<void, AppError>>;
}

/**
 * Message rollback 契约：session-fs 门面依赖的回滚窄切片（唯一实现住
 * manager 层 message-rollback.manager，结构满足本接口即可注入）。
 */
export interface MessageRollbackService {
    rollbackToMessage(sessionId: string, projectId: string, messageId: string, options?: RollbackOptions): Promise<Result<void, AppError>>;
}
